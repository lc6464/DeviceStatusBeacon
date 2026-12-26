import { isValidRound } from "./agent-round.js";

/** @typedef {{text: string, editing: boolean, revision: number}} Draft 输入草稿 */
/** @typedef {Draft & {id: string, endpoint: string, model: string}} PendingQuestion 已发送但尚未保存回答的问题 */

/**
 * @typedef {object} SessionSummary 会话摘要
 * @property {string} id 本地会话标识
 * @property {string} title 会话标题，空字符串表示尚未命名
 * @property {number} lastRound 预期的末轮序号，空会话为 0
 * @property {number} revision 仅在追加、替换或删除轮次时递增
 * @property {number} updatedAt 最近一次创建或变更轮次的时间戳，单位为毫秒
 * @property {string} [endpoint] 最近一次保存回答时使用的接口地址
 * @property {string} [model] 最近一次保存回答时使用的模型名称
 * @property {Draft|null} [draft] 输入框中的草稿，可与待处理问题同时存在
 * @property {PendingQuestion|null} [pending] 已发起但尚未保存完整回答的问题
 */

/**
 * @typedef {object} LoadedSession 已加载的会话
 * @property {SessionSummary} summary 会话摘要
 * @property {(import("./agent-round.js").StoredRound|null)[]} rounds 按序号排列的轮次，缺失或损坏的位置保留 null
 * @property {boolean} damaged 是否因摘要末轮序号异常或轮次损坏而只读
 */

/** 当前浏览器在本应用路径下保存的会话数量上限 */
export const maxSessions = 20;

/**
 * 等待单个数据库请求的结果
 * @template T
 * @param {IDBRequest<T>} request
 * @returns {Promise<T>}
 */
function getRequestResult(request) {
    // 将单个请求的成功和失败事件转换为 Promise
    // 写入结果是否生效还要等待所属事务提交
    const { promise, resolve, reject } = Promise.withResolvers();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    return promise;
}

/**
 * 为会话或待处理问题生成本地标识
 * @returns {string} 局域网 HTTP 页面也能生成的随机标识
 */
export function newId() {
    return crypto.getRandomValues(new Uint32Array(4)).join("-");
}

/**
 * 判断轮次序号是否为指定范围内的整数
 * @param {number} number 待检查的轮次序号
 * @param {number} min 最小序号，校验空会话的末轮序号时允许为 0
 * @param {number} max 允许的最大序号
 * @returns {boolean} 序号是否有效
 */
function isValidRoundNumber(number, min, max) {
    return Number.isInteger(number) && number >= min && number <= max;
}

/**
 * 构造指定会话的复合主键范围
 * @param {string} sessionId 会话 ID
 * @param {number} [lastRoundNumber] 包含的末轮序号，省略时选择全部轮次
 * @returns {IDBKeyRange} 按轮次升序读取或删除的范围
 */
function getRoundKeyRange(sessionId, lastRoundNumber = Infinity) {
    return IDBKeyRange.bound([sessionId, -Infinity], [sessionId, lastRoundNumber]);
}

/**
 * 在写事务内核对轮次版本，保留其他操作刚写入的输入内容
 * @param {IDBObjectStore} sessions 会话摘要仓库
 * @param {SessionSummary} summary 操作开始时的会话摘要
 * @returns {Promise<SessionSummary>} 最新会话摘要
 * @throws {Error} 会话已删除或轮次已变动
 */
async function getSessionForUpdate(sessions, summary) {
    // 在调用方的写事务内读取最新摘要并核对轮次版本
    // 输入变化不递增版本，后续写入需在最新摘要上合并
    const stored = await getRequestResult(sessions.get(summary.id));
    if (stored == null || stored.revision !== summary.revision) {
        throw new Error("会话已被删除或修改，请重新打开。");
    }
    return stored;
}

/** 管理本地会话、轮次及跨标签页独占锁 */
export class AgentStore {
    /** @type {IDBDatabase} 当前应用的会话数据库连接 */
    #database;
    /** @type {number} 每个会话允许保存的最大轮次 */
    #maxRounds;

    /**
     * 绑定已打开的数据库连接和轮次上限
     * @param {IDBDatabase} database 会话数据库连接
     * @param {number} maxRounds 每个会话允许保存的最大轮次
     */
    constructor(database, maxRounds) {
        this.#database = database;
        this.#maxRounds = maxRounds;
    }

    /**
     * 打开本地数据库，首次使用时分别创建会话摘要和轮次仓库
     * @param {string} databaseName 当前应用的会话数据库名称
     * @param {number} maxRounds 每个会话允许保存的最大轮次
     * @returns {Promise<AgentStore>} 已连接的会话存储
     */
    static async open(databaseName, maxRounds) {
        const request = indexedDB.open(databaseName, 1);
        // 首次建库时初始化存储结构，分别保存摘要和轮次，复合主键使同一会话的轮次按序排列
        request.onupgradeneeded = () => {
            request.result.createObjectStore("sessions", { keyPath: "id" });
            request.result.createObjectStore("rounds", { keyPath: ["sessionId", "number"] });
        };
        const database = await getRequestResult(request);
        // 其他页面请求升级或删除数据库时关闭本次连接，避免阻塞变更
        database.onversionchange = () => database.close();
        return new AgentStore(database, maxRounds);
    }

    /**
     * 在同一个读写事务中修改会话摘要和轮次
     * 回调内只等待该事务的数据库请求，避免事务在其他异步操作期间提前结束。
     * @template T
     * @param {(sessions: IDBObjectStore, rounds: IDBObjectStore) => Promise<T>} action 事务内的操作
     * @returns {Promise<T>} 事务提交后返回操作结果
     */
    async #runWriteTransaction(action) {
        // 在调用写入逻辑前监听事务完成和中止事件
        // 摘要和轮次共用一次事务，任一写入失败都需要一起回滚
        const transaction = this.#database.transaction(["sessions", "rounds"], "readwrite");
        const completion = Promise.withResolvers();
        transaction.oncomplete = () => completion.resolve();
        transaction.onabort = () => completion.reject(transaction.error);
        try {
            const result = await action(transaction.objectStore("sessions"), transaction.objectStore("rounds"));
            // 等待整个事务提交，单个请求成功后仍可能发生回滚
            await completion.promise;
            return result;
        } catch (error) {
            // 业务校验或写入逻辑抛出异常时主动中止仍在进行的事务
            if (transaction.error == null) {
                try {
                    transaction.abort();
                } catch {
                    // 忽略事务已经结束时再次中止产生的异常
                }
            }
            // 等待回滚结束，向调用方保留最初导致失败的异常
            await completion.promise.catch(() => { });
            throw error;
        }
    }

    /**
     * 按最近更新时间倒序读取会话摘要，不加载轮次正文
     * @returns {Promise<SessionSummary[]>} 本地会话列表
     */
    async listSessions() {
        const sessions = await getRequestResult(this.#database.transaction("sessions").objectStore("sessions").getAll());
        return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
    }

    /**
     * 尝试独占会话
     * @param {string} sessionId 会话 ID
     * @returns {Promise<(() => void)|null>} 释放锁的函数，已被占用时返回 null
     */
    tryLockSession(sessionId) {
        const lockName = `${this.#database.name}:${sessionId}`;
        const { promise, resolve, reject } = Promise.withResolvers();

        // 尝试独占会话，已被其他页面占用时立即返回
        navigator.locks.request(lockName, { ifAvailable: true }, async lock => {
            if (lock == null) {
                resolve(null);
                return;
            }

            // 将释放函数交给页面，并等待页面切换会话或离开时调用
            // 持锁回调结束后浏览器才会释放锁
            const { promise: waitForRelease, resolve: release } = Promise.withResolvers();
            resolve(release);
            await waitForRelease;
        }).catch(reject);

        return promise;
    }

    /**
     * 在同一只读事务内获取会话摘要和所有轮次
     * @param {string} sessionId 会话 ID
     * @returns {Promise<LoadedSession>} 已加载的会话
     */
    async loadSession(sessionId) {
        // 在同一个只读事务内读取摘要和轮次，避免两次读取之间末轮发生变动
        const transaction = this.#database.transaction(["sessions", "rounds"]);
        const [summary, records] = await Promise.all([
            getRequestResult(transaction.objectStore("sessions").get(sessionId)),
            getRequestResult(transaction.objectStore("rounds").getAll(getRoundKeyRange(sessionId)))
        ]);
        if (summary == null) {
            throw new Error("此会话已被删除，请选择其他会话。");
        }

        // 先校验末轮序号，避免用损坏的摘要直接分配数组
        // 摘要无效时仅按实际读到的轮次恢复展示，整个会话保持只读
        const validLastRound = isValidRoundNumber(summary.lastRound, 0, this.#maxRounds);
        const limit = validLastRound ? summary.lastRound : this.#maxRounds;
        const rounds = Array(validLastRound ? summary.lastRound : 0).fill(null);
        let damaged = !validLastRound;
        for (const record of records) {
            // 跳过无效序号并标记损坏，禁止越界记录扩展数组或覆盖其他位置
            if (!isValidRoundNumber(record.number, 1, limit)) {
                damaged = true;
                continue;
            }

            // 摘要无效时按需补齐空位，缺失或校验失败的轮次仍保留原位置
            while (rounds.length < record.number) {
                rounds.push(null);
            }
            if (isValidRound(record)) {
                rounds[record.number - 1] = record;
            }
        }
        return { summary, rounds, damaged: damaged || rounds.includes(null) };
    }

    /**
     * 创建空会话或复制原会话的连续前缀
     * @param {SessionSummary|null} [source] 分叉来源，创建空会话时省略
     * @param {number} [lastRoundNumber] 分叉时包含的最后一轮序号
     * @returns {Promise<string>} 新会话 ID
     */
    createSession(source = null, lastRoundNumber = 0) {
        return this.#runWriteTransaction(async (sessions, rounds) => {
            // 在新增会话的写事务内检查剩余名额
            // 多个标签页同时创建时，页面上显示的数量可能已经过期
            const sessionCount = await getRequestResult(sessions.count());
            if (sessionCount >= maxSessions) {
                throw new Error(`当前数据库共有 ${sessionCount} 个会话，已达到或超过最大会话数 ${maxSessions}，请先删除一个会话。`);
            }

            const id = newId();
            const summary = { id, title: "", lastRound: lastRoundNumber, revision: 0, updatedAt: Date.now() };
            // 分叉前复核原会话版本和前缀完整性，不复制草稿及待处理问题
            if (source != null) {
                const original = await getSessionForUpdate(sessions, source);
                // 仅复制读取时可展示的整数序号，避免额外的异常键阻止恢复完好的前缀
                const records = await getRequestResult(rounds.getAll(getRoundKeyRange(source.id, lastRoundNumber)));
                const limit = isValidRoundNumber(original.lastRound, 0, this.#maxRounds) ? original.lastRound : this.#maxRounds;
                const prefix = records.filter(record => isValidRoundNumber(record.number, 1, limit));
                // 逐轮核对从首轮到分叉点的序号与内容，分叉点之后的损坏不影响复制
                if (lastRoundNumber > limit || prefix.length !== lastRoundNumber
                    || prefix.some((round, index) => round.number !== index + 1 || !isValidRound(round))) {
                    throw new Error("所选范围包含损坏的轮次，请从更早的回答分叉。");
                }

                // 沿用原会话的模型配置，复制轮次时只替换所属会话 ID
                summary.title = `分支 · ${original.title}`;
                summary.endpoint = original.endpoint;
                summary.model = original.model;
                for (const record of prefix) {
                    rounds.add({ ...record, sessionId: id });
                }
            }
            sessions.add(summary);
            return id;
        });
    }

    /**
     * 在同一事务内删除摘要、草稿和全部轮次
     * @param {SessionSummary} summary 要删除的会话
     * @returns {Promise<void>} 删除提交后完成
     */
    removeSession(summary) {
        return this.#runWriteTransaction(async (sessions, rounds) => {
            // 核对版本后按会话键范围删除全部轮次，存在缺号时也能清理后续记录
            await getSessionForUpdate(sessions, summary);
            sessions.delete(summary.id);
            rounds.delete(getRoundKeyRange(summary.id));
        });
    }

    /**
     * 更新指定的输入字段，保留请求期间输入的下一条草稿
     * @param {SessionSummary} summary 提供会话 ID、预期版本及待清除请求标识的摘要
     * @param {{draft?: Draft|null, pending?: PendingQuestion|null}} changes 省略字段保留原值，传入 null 清空字段
     * @returns {Promise<SessionSummary>} 合并输入变更后的最新摘要
     */
    updateSessionInput(summary, changes) {
        return this.#runWriteTransaction(async sessions => {
            const stored = await getSessionForUpdate(sessions, summary);
            // 拒绝用新请求覆盖尚未处理的问题，仍允许单独更新草稿
            if (changes.pending != null && stored.pending != null) {
                throw new Error("上一次请求尚未处理，请重新打开会话。");
            }
            // 清除待处理问题前核对请求标识，冲突时一并拒绝草稿变更
            // 其他标签页丢弃旧问题并重新发送时，会话版本可能保持不变
            if (changes.pending === null && stored.pending?.id !== summary.pending?.id) {
                throw new Error("待处理的问题已变更，请重新打开会话。");
            }
            // 只合并调用方提供的字段，保留同时存在的另一份输入
            Object.assign(stored, changes);
            sessions.put(stored);
            return stored;
        });
    }

    /**
     * 在同一事务内追加或替换末轮并清除待处理问题
     * @param {SessionSummary} summary 提供会话 ID 和预期版本的摘要
     * @param {import("./agent-round.js").CompletedRound} round 已通过协议校验的完整回答
     * @returns {Promise<{summary: SessionSummary, record: import("./agent-round.js").StoredRound}>} 提交后的摘要和记录
     */
    saveRound(summary, round) {
        return this.#runWriteTransaction(async (sessions, rounds) => {
            const stored = await getSessionForUpdate(sessions, summary);
            // 核对待处理问题的请求标识和完整回答
            // 取消后重新提问可能沿用同一轮次版本，仅比较版本无法区分两次请求
            const pending = stored.pending;
            if (pending == null || pending.id !== summary.pending?.id || !isValidRound(round)) {
                throw new Error("本轮记录不完整或已更改。");
            }

            // 编辑时沿用末轮序号，追加时才占用新的轮次名额
            const number = pending.editing ? stored.lastRound : stored.lastRound + 1;
            if (!isValidRoundNumber(number, 1, this.#maxRounds)) {
                throw new Error("会话轮次已达上限。");
            }

            const record = { ...round, sessionId: stored.id, number };
            // 重发时整体替换末轮，追加时使用 add 拒绝覆盖已有记录
            if (pending.editing) {
                rounds.put(record);
            } else {
                rounds.add(record);
            }

            // 更新末轮序号并记录本轮使用的接口和模型
            stored.lastRound = number;
            stored.endpoint = pending.endpoint;
            stored.model = pending.model;
            // 仅在会话还没有标题时使用问题摘要，保留分支名称
            if (stored.title === "") {
                stored.title = round.userText.trim().replace(/\s+/g, " ").slice(0, 32);
            }

            // 递增轮次版本并清除已完成的问题，保留等待回答时输入的新草稿
            stored.updatedAt = Date.now();
            stored.revision++;
            stored.pending = null;
            sessions.put(stored);
            return { summary: stored, record };
        });
    }

    /**
     * 删除最后一整轮，保留空会话及输入草稿
     * @param {SessionSummary} summary 当前会话摘要
     * @returns {Promise<SessionSummary>} 递增版本后的会话摘要
     */
    removeLastRound(summary) {
        return this.#runWriteTransaction(async (sessions, rounds) => {
            const stored = await getSessionForUpdate(sessions, summary);
            // 仅在存在末轮且没有待处理问题时允许删除
            if (stored.lastRound === 0 || stored.pending != null) {
                throw new Error("当前无法删除最后一轮。");
            }

            // 删除整轮并递增版本，保留草稿原文供页面重新判断编辑状态
            rounds.delete([stored.id, stored.lastRound]);
            stored.lastRound--;
            stored.revision++;
            stored.updatedAt = Date.now();
            if (stored.lastRound === 0) {
                stored.title = "";
            }
            sessions.put(stored);
            return stored;
        });
    }
}