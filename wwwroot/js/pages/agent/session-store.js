/** @import { CompletedRound, LoadedRound, StoredRound } from "./round.js" */

import { hasText, isValidRound, isValidRoundNumber } from "./round.js";

/** @typedef {{text: string, isEditingLastRound: boolean}} Draft 输入草稿 */

/**
 * @typedef {object} SessionSummary 会话摘要
 * @property {string} sessionId 本地会话标识
 * @property {string} title 会话标题，空字符串表示尚未命名
 * @property {number} lastRoundNumber 预期的末轮序号，空会话为 0
 * @property {number} updatedAt 最近一次创建或变更轮次的时间戳，单位为毫秒
 * @property {Draft|null} [draft] 输入框中的草稿，可与待处理问题同时存在
 * @property {Draft|null} [pending] 已发起但尚未保存完整回答的问题
 */

/**
 * @typedef {object} LoadedSession 已加载的会话
 * @property {SessionSummary} sessionSummary 会话摘要
 * @property {LoadedRound[]} loadedRounds 按序号升序排列的实际记录，不为缺失轮次分配空间
 * @property {number} lastForkableRoundNumber 可分叉的最大轮次序号，0 表示没有可分叉的轮次
 * @property {boolean} isDamaged 是否因摘要末轮序号异常或轮次损坏而只读
 */

/** 当前浏览器在本应用路径下保存的会话数量上限 */
export const maxSessions = 20;

/**
 * 说明当前会话数量及新建或分叉所需释放的名额
 * @param {number} sessionCount 当前本地会话数量
 * @returns {string|null} 会话数量限制提示，仍有名额时返回 null
 */
export function getSessionLimitMessage(sessionCount) {
    if (sessionCount < maxSessions) {
        return null;
    }

    const requiredDeletions = sessionCount - maxSessions + 1;
    return `本地已有 ${sessionCount} 个会话，上限为 ${maxSessions} 个，请先删除 ${requiredDeletions} 个会话，再新建或分叉。`;
}

/**
 * 获取追加或编辑轮次时的容量限制提示
 * @param {number} roundCount 已保存的轮数
 * @param {number} maxRounds 当前会话的轮次上限
 * @param {boolean} isEditingLastRound 是否替换最后一轮
 * @returns {string|null} 轮次限制提示，允许本次写入时返回 null
 */
export function getRoundLimitMessage(roundCount, maxRounds, isEditingLastRound) {
    // 编辑末轮沿用原有名额，超过现行上限的旧会话仍需先减少轮次
    if (roundCount < maxRounds || (roundCount === maxRounds && isEditingLastRound)) {
        return null;
    }

    return roundCount === maxRounds
        ? `当前会话已有 ${roundCount} 轮，已达上限。`
        : `当前会话已有 ${roundCount} 轮，超过了 ${maxRounds} 轮的上限。`;
}

/**
 * 等待单个数据库请求的结果
 * @template T
 * @param {IDBRequest<T>} request 当前事务中的数据库请求
 * @returns {Promise<T>} 当前请求的执行结果
 */
function getRequestResult(request) {
    // 将单个请求的成功和失败事件转换为 Promise
    // 写入结果是否生效还要等待所属事务提交
    /** @type {PromiseWithResolvers<T>} */
    const { promise, resolve, reject } = Promise.withResolvers();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    return promise;
}

/**
 * 生成本地会话标识
 * @returns {string} 局域网 HTTP 页面也能生成的随机标识
 */
function createSessionId() {
    return crypto.getRandomValues(new Uint32Array(4)).join("-");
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
 * 校验实际轮次并统计从首轮开始的连续完整轮数
 * @param {StoredRound[]} storedRounds 按复合主键升序读取的待校验记录
 * @param {boolean} [stopOnDamage] 是否在首个缺失或损坏的轮次处停止校验
 * @returns {{loadedRounds: LoadedRound[], intactRoundCount: number}} 可展示的轮次及连续完整轮数
 */
function validateRoundRecords(storedRounds, stopOnDamage = false) {
    /** @type {LoadedRound[]} */
    const loadedRounds = [];
    let intactRoundCount = 0;
    for (const storedRound of storedRounds) {
        // 跳过无法定位的记录，保留其余轮次的原始序号和顺序
        if (!isValidRoundNumber(storedRound.roundNumber)) {
            continue;
        }

        // 分叉时遇到序号缺口便停止，跳过后续的消息和工具调用校验
        const isContinuous = storedRound.roundNumber === intactRoundCount + 1;
        if (stopOnDamage && !isContinuous) {
            break;
        }

        // 加载会话时保留缺口之后的完整记录，仅累计从首轮开始的连续完整轮数
        if (isValidRound(storedRound)) {
            if (isContinuous) {
                intactRoundCount++;
            }
            loadedRounds.push(storedRound);
            continue;
        }

        // 分叉时遇到损坏记录便停止，仅在加载会话时保留序号和可读的提问
        if (stopOnDamage) {
            break;
        }
        loadedRounds.push({
            roundNumber: storedRound.roundNumber,
            userText: hasText(storedRound.userText) ? storedRound.userText : null
        });
    }

    return { loadedRounds, intactRoundCount };
}

/**
 * 读取待修改会话的最新摘要
 * @param {IDBObjectStore} sessionStore 会话摘要仓库
 * @param {SessionSummary} sessionSummary 操作开始时的会话摘要
 * @returns {Promise<SessionSummary>} 最新会话摘要
 * @throws {Error} 会话已删除
 */
async function getSessionForUpdate(sessionStore, sessionSummary) {
    // 在写事务中读取最新草稿，避免保存回答时覆盖等待期间的新输入
    const storedSummary = await getRequestResult(sessionStore.get(sessionSummary.sessionId));
    if (storedSummary == null) {
        throw new Error("会话已被删除，请重新打开。");
    }
    return storedSummary;
}

/** 管理本地会话、轮次及跨标签页独占锁 */
export class AgentSessionStore {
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
     * @returns {Promise<AgentSessionStore>} 已连接的会话存储
     */
    static async open(databaseName, maxRounds) {
        const request = indexedDB.open(databaseName, 1);
        // 首次建库时初始化存储结构，分别保存摘要和轮次，复合主键使同一会话的轮次按序排列
        request.onupgradeneeded = () => {
            request.result.createObjectStore("sessions", { keyPath: "sessionId" });
            request.result.createObjectStore("rounds", { keyPath: ["sessionId", "roundNumber"] });
        };
        const database = await getRequestResult(request);
        // 其他页面请求升级或删除数据库时关闭本次连接，避免阻塞变更
        database.onversionchange = () => database.close();
        return new AgentSessionStore(database, maxRounds);
    }

    /**
     * 在同一个读写事务中修改会话摘要和轮次
     * 回调内只等待该事务的数据库请求，避免事务在其他异步操作期间提前结束。
     * @template T
     * @param {(sessionStore: IDBObjectStore, roundStore: IDBObjectStore) => Promise<T>} action 事务内的操作
     * @returns {Promise<T>} 事务提交后返回操作结果
     */
    async #runWriteTransaction(action) {
        // 在调用写入逻辑前监听事务完成和中止事件
        // 摘要和轮次共用一次事务，任一写入失败都需要一起回滚
        const transaction = this.#database.transaction(["sessions", "rounds"], "readwrite");
        /** @type {PromiseWithResolvers<void>} */
        const completion = Promise.withResolvers();
        transaction.oncomplete = () => completion.resolve();
        transaction.onabort = () => completion.reject(transaction.error);
        let result;
        try {
            result = await action(transaction.objectStore("sessions"), transaction.objectStore("rounds"));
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

        // 等待整个事务提交，单个请求成功后仍可能发生回滚
        await completion.promise;
        return result;
    }

    /**
     * 按最近更新时间倒序读取会话摘要，不加载轮次正文
     * @returns {Promise<SessionSummary[]>} 本地会话列表
     */
    async listSessions() {
        const sessionSummaries = await getRequestResult(this.#database.transaction("sessions").objectStore("sessions").getAll());
        return sessionSummaries.sort((a, b) => b.updatedAt - a.updatedAt);
    }

    /**
     * 尝试独占会话
     * @param {string} sessionId 会话 ID
     * @returns {Promise<(() => void)|null>} 释放锁的函数，已被占用时返回 null
     */
    tryLockSession(sessionId) {
        const lockName = `${this.#database.name}:${sessionId}`;
        /** @type {PromiseWithResolvers<(() => void)|null>} */
        const { promise, resolve, reject } = Promise.withResolvers();

        // 尝试独占会话，已被其他页面占用时立即返回
        navigator.locks.request(lockName, { ifAvailable: true }, async lock => {
            if (lock == null) {
                resolve(null);
                return;
            }

            // 将释放函数交给页面，并等待页面切换会话或离开时调用
            // 持锁回调结束后浏览器才会释放锁
            /** @type {PromiseWithResolvers<void>} */
            const { promise: waitForRelease, resolve: release } = Promise.withResolvers();
            resolve(release);
            await waitForRelease;
        }).catch(reject);

        return promise;
    }

    /**
     * 加载会话摘要和历史轮次并标记缺失或损坏的记录
     * @param {string} sessionId 会话 ID
     * @returns {Promise<LoadedSession>} 已加载的会话
     */
    async loadSession(sessionId) {
        // 在同一个只读事务内读取摘要和轮次，避免两次读取之间末轮发生变动
        const transaction = this.#database.transaction(["sessions", "rounds"]);
        const [sessionSummary, storedRounds] = await Promise.all([
            getRequestResult(transaction.objectStore("sessions").get(sessionId)),
            getRequestResult(transaction.objectStore("rounds").getAll(getRoundKeyRange(sessionId)))
        ]);
        if (sessionSummary == null) {
            throw new Error("此会话已被删除，请选择其他会话。");
        }

        // 按实际记录恢复历史，现行轮次上限不限制旧会话的展示范围
        const { loadedRounds, intactRoundCount } = validateRoundRecords(storedRounds);
        // 将连续完整轮数与实际记录数、摘要预期轮数比较，标记不一致的会话
        // 分叉只受连续完整轮数和新会话容量限制，摘要偏小也能恢复后续完整轮次
        const isDamaged = intactRoundCount !== storedRounds.length || intactRoundCount !== sessionSummary.lastRoundNumber;
        const lastForkableRoundNumber = Math.min(intactRoundCount, this.#maxRounds);
        return { sessionSummary, loadedRounds, isDamaged, lastForkableRoundNumber };
    }

    /**
     * 创建空会话或从指定轮次分叉
     * @param {SessionSummary|null} [sourceSummary] 分叉来源，创建空会话时省略
     * @param {number} [lastRoundNumber] 分叉时包含的最后一轮序号
     * @returns {Promise<string>} 新会话 ID
     */
    createSession(sourceSummary = null, lastRoundNumber = 0) {
        return this.#runWriteTransaction(async (sessionStore, roundStore) => {
            // 在新增会话的写事务内检查剩余名额
            // 多个标签页同时创建时，页面上显示的数量可能已经过期
            const sessionCount = await getRequestResult(sessionStore.count());
            const sessionLimitMessage = getSessionLimitMessage(sessionCount);
            if (sessionLimitMessage != null) {
                throw new Error(sessionLimitMessage);
            }

            const sessionId = createSessionId();
            const sessionSummary = { sessionId, title: "", lastRoundNumber, updatedAt: Date.now() };
            // 分叉前复核所选轮次的完整性，不复制草稿及待处理问题
            if (sourceSummary != null) {
                // 按新会话的容量限制分叉点，原摘要可能没有记载全部完整轮次
                if (!isValidRoundNumber(lastRoundNumber)) {
                    throw new Error("分叉轮次序号无效。");
                }
                if (lastRoundNumber > this.#maxRounds) {
                    throw new Error(`分叉需要复制 ${lastRoundNumber} 轮，超出新会话的 ${this.#maxRounds} 轮上限。`);
                }
                const storedRounds = await getRequestResult(roundStore.getAll(getRoundKeyRange(sourceSummary.sessionId, lastRoundNumber)));
                // 在写事务内重新校验分叉范围，不能沿用打开会话时的校验结果
                // 查询止于分叉点，从首轮到该轮连续有效即可复制相应记录
                const { loadedRounds, intactRoundCount } = validateRoundRecords(storedRounds, true);
                if (intactRoundCount !== lastRoundNumber) {
                    throw new Error("所选范围内有轮次丢失或损坏，请重新打开会话查看可分叉的范围。");
                }

                // 复制分叉范围内的完整轮次，只替换所属会话 ID
                sessionSummary.title = `分支 · ${sourceSummary.title}`;
                for (const round of loadedRounds) {
                    roundStore.add({ ...round, sessionId });
                }
            }
            sessionStore.add(sessionSummary);
            return sessionId;
        });
    }

    /**
     * 删除指定会话的摘要、输入记录及全部轮次
     * @param {SessionSummary} sessionSummary 要删除的会话
     * @returns {Promise<void>} 删除提交后完成
     */
    removeSession(sessionSummary) {
        return this.#runWriteTransaction(async (sessionStore, roundStore) => {
            // 按会话键范围删除全部轮次，存在缺号时也能清理后续记录
            sessionStore.delete(sessionSummary.sessionId);
            roundStore.delete(getRoundKeyRange(sessionSummary.sessionId));
        });
    }

    /**
     * 按需更新会话草稿和待处理问题
     * @param {SessionSummary} sessionSummary 当前会话摘要
     * @param {{draft?: Draft|null, pending?: Draft|null}} changes 省略字段保留原值，传入 null 清空字段
     * @returns {Promise<SessionSummary>} 合并输入变更后的最新摘要
     */
    updateSessionInput(sessionSummary, changes) {
        return this.#runWriteTransaction(async sessionStore => {
            const storedSummary = await getSessionForUpdate(sessionStore, sessionSummary);
            // 拒绝用新请求覆盖尚未处理的问题，仍允许单独更新草稿
            if (changes.pending != null && storedSummary.pending != null) {
                throw new Error("上次的问题尚未处理，请重新打开会话。");
            }
            // 只合并调用方提供的字段，保留同时存在的另一份输入
            Object.assign(storedSummary, changes);
            sessionStore.put(storedSummary);
            return storedSummary;
        });
    }

    /**
     * 保存完整问答并同步更新会话摘要和待处理状态
     * @param {SessionSummary} sessionSummary 当前会话摘要
     * @param {CompletedRound} completedRound 已通过协议校验的完整回答，外部应当保证其有效
     * @returns {Promise<{updatedSummary: SessionSummary, savedRound: StoredRound}>} 提交后的会话摘要和已保存轮次
     */
    saveRound(sessionSummary, completedRound) {
        return this.#runWriteTransaction(async (sessionStore, roundStore) => {
            const storedSummary = await getSessionForUpdate(sessionStore, sessionSummary);
            const pendingQuestion = storedSummary.pending;
            if (pendingQuestion == null) {
                throw new Error("没有待保存的问题，请重新打开会话。");
            }

            // 编辑时沿用末轮序号，追加时才占用新的轮次名额
            const roundNumber = pendingQuestion.isEditingLastRound
                ? storedSummary.lastRoundNumber
                : storedSummary.lastRoundNumber + 1;
            if (!isValidRoundNumber(roundNumber)) {
                throw new Error("轮次序号无效，请重新打开会话。");
            }
            const roundLimitMessage = getRoundLimitMessage(
                storedSummary.lastRoundNumber, this.#maxRounds, pendingQuestion.isEditingLastRound
            );
            if (roundLimitMessage != null) {
                throw new Error(roundLimitMessage);
            }

            const savedRound = { ...completedRound, sessionId: storedSummary.sessionId, roundNumber };
            // 重发时整体替换末轮，追加时使用 add 拒绝覆盖已有记录
            if (pendingQuestion.isEditingLastRound) {
                roundStore.put(savedRound);
            } else {
                roundStore.add(savedRound);
            }

            // 更新末轮序号
            storedSummary.lastRoundNumber = roundNumber;

            // 仅在会话还没有标题时使用问题摘要作为会话标题
            if (storedSummary.title === "") {
                storedSummary.title = completedRound.userText.trim().replace(/\s+/g, " ").slice(0, 32);
            }

            // 清除已完成的问题，保留等待回答时输入的新草稿
            storedSummary.updatedAt = Date.now();
            storedSummary.pending = null;
            sessionStore.put(storedSummary);
            return { updatedSummary: storedSummary, savedRound };
        });
    }

    /**
     * 删除最后一整轮，保留空会话及输入草稿
     * @param {SessionSummary} sessionSummary 当前会话摘要
     * @returns {Promise<SessionSummary>} 删除后的会话摘要
     */
    removeLastRound(sessionSummary) {
        return this.#runWriteTransaction(async (sessionStore, roundStore) => {
            const storedSummary = await getSessionForUpdate(sessionStore, sessionSummary);
            // 仅在存在末轮且没有待处理问题时允许删除
            if (storedSummary.lastRoundNumber === 0 || storedSummary.pending != null) {
                throw new Error("当前无法删除最后一轮。");
            }

            // 删除整轮并退出末轮编辑，防止旧草稿覆盖上一轮回答
            roundStore.delete([storedSummary.sessionId, storedSummary.lastRoundNumber]);
            storedSummary.lastRoundNumber--;
            if (storedSummary.draft != null) {
                storedSummary.draft.isEditingLastRound = false;
            }
            storedSummary.updatedAt = Date.now();
            if (storedSummary.lastRoundNumber === 0) {
                storedSummary.title = "";
            }
            sessionStore.put(storedSummary);
            return storedSummary;
        });
    }
}