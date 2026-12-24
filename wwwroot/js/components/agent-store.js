import { validRound } from "./agent-round.js";

/** @typedef {{text: string, editing: boolean, revision: number}} Draft 输入草稿 */
/** @typedef {Draft & {id: string, endpoint: string, model: string}} PendingQuestion 已发送但尚未保存回答的问题 */

/**
 * @typedef {object} Session 会话摘要
 * @property {string} id
 * @property {string} title
 * @property {number} lastRound
 * @property {number} revision 仅在追加、替换或删除轮次时递增
 * @property {number} updatedAt
 * @property {string} [endpoint]
 * @property {string} [model]
 * @property {Draft|null} [draft]
 * @property {PendingQuestion|null} [pending]
 */

/** 当前浏览器在本应用路径下保存的会话数量上限 */
export const maxSessions = 20;

const databaseName = `deviceStatusBeacon.agent:${location.pathname.toLowerCase().replace(/\/$/, "")}`;
/** @type {IDBDatabase} */
let database;

/**
 * 打开本地数据库，首次使用时分别创建会话摘要和轮次仓库
 * @returns {Promise<void>} 数据库连接就绪后完成
 */
export async function openDatabase() {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
        request.result.createObjectStore("sessions", { keyPath: "id" });
        request.result.createObjectStore("rounds", { keyPath: ["sessionId", "number"] });
    };
    database = await read(request);
    database.onversionchange = () => database.close();
}

/**
 * 等待单个数据库请求的结果
 * @template T
 * @param {IDBRequest<T>} request
 * @returns {Promise<T>}
 */
function read(request) {
    const { promise, resolve, reject } = Promise.withResolvers();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    return promise;
}

/**
 * 在同一个读写事务中修改会话摘要和轮次
 * 回调内只等待该事务的数据库请求，避免事务在其他异步操作期间提前结束。
 * @template T
 * @param {(sessions: IDBObjectStore, rounds: IDBObjectStore) => Promise<T>} action 事务内的操作
 * @returns {Promise<T>} 事务提交后返回操作结果
 */
async function write(action) {
    const transaction = database.transaction(["sessions", "rounds"], "readwrite");
    const completion = Promise.withResolvers();
    transaction.oncomplete = () => completion.resolve();
    transaction.onabort = () => completion.reject(transaction.error);
    try {
        const result = await action(transaction.objectStore("sessions"), transaction.objectStore("rounds"));
        // 等待整个事务提交，单个请求成功后仍可能发生回滚
        await completion.promise;
        return result;
    } catch (error) {
        if (transaction.error == null) {
            try {
                transaction.abort();
            } catch {
                // 事务可能已由浏览器中止
            }
        }
        // 等待回滚结束，向调用方保留最初导致失败的异常
        await completion.promise.catch(() => { });
        throw error;
    }
}

/**
 * 为会话或待处理问题生成本地标识
 * @returns {string} 局域网 HTTP 页面也能生成的随机标识
 */
export function newId() {
    return crypto.getRandomValues(new Uint32Array(4)).join("-");
}

/**
 * 构造指定会话的复合主键范围
 * @param {string} id 会话 ID
 * @param {number} [last] 包含的末轮序号，省略时选择全部轮次
 * @returns {IDBKeyRange} 按轮次升序读取或删除的范围
 */
function range(id, last = Infinity) {
    return IDBKeyRange.bound([id, 0], [id, last]);
}

/**
 * 按最近更新时间倒序读取会话摘要，不加载轮次正文
 * @returns {Promise<Session[]>} 本地会话列表
 */
export async function listSessions() {
    const sessions = await read(database.transaction("sessions").objectStore("sessions").getAll());
    return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * 尝试独占会话
 * @param {string} id 会话 ID
 * @returns {Promise<(() => void)|null>} 释放锁的函数，已被占用时返回 null
 */
export async function lockSession(id) {
    const acquired = Promise.withResolvers();
    navigator.locks.request(`${databaseName}:${id}`, { ifAvailable: true }, lock => {
        if (lock == null) {
            acquired.resolve(null);
            return;
        }

        // 将释放函数交给页面，持锁回调继续等待页面切换会话或离开
        // 回调返回的 Promise 完成后浏览器才会释放锁
        const released = Promise.withResolvers();
        acquired.resolve(released.resolve);
        return released.promise;
    }).catch(acquired.reject);
    return acquired.promise;
}

/**
 * 在写事务内核对轮次版本，保留其他操作刚写入的输入内容
 * @param {IDBObjectStore} sessions 会话摘要仓库
 * @param {Session} session 操作开始时的会话摘要
 * @returns {Promise<Session>} 最新会话摘要
 * @throws {Error} 会话已删除或轮次已变动
 */
async function current(sessions, session) {
    const stored = await read(sessions.get(session.id));
    if (stored == null || stored.revision !== session.revision) {
        throw new Error("会话已被删除或修改，请重新打开。");
    }
    return stored;
}

/**
 * 在同一只读事务内获取会话摘要和所有轮次
 * @param {string} id 会话 ID
 * @returns {Promise<{session: Session, rounds: (import("./agent-round.js").StoredRound|null)[]}>} 缺失或损坏的轮次保留空位
 */
export async function loadSession(id) {
    const transaction = database.transaction(["sessions", "rounds"]);
    const [session, records] = await Promise.all([
        read(transaction.objectStore("sessions").get(id)),
        read(transaction.objectStore("rounds").getAll(range(id)))
    ]);
    if (session == null) {
        throw new Error("此会话已被删除，请选择其他会话。");
    }

    // 按实际序号填充空位，避免缺失记录导致后续轮次前移
    const rounds = Array(session.lastRound).fill(null);
    for (const record of records) {
        if (validRound(record)) {
            rounds[record.number - 1] = record;
        }
    }
    return { session, rounds };
}

/**
 * 创建空会话或复制原会话的连续前缀
 * @param {Session|null} [source] 分叉来源，创建空会话时省略
 * @param {number} [last] 分叉时包含的最后一轮序号
 * @returns {Promise<string>} 新会话 ID
 */
export function createSession(source = null, last = 0) {
    return write(async (sessions, rounds) => {
        if (await read(sessions.count()) >= maxSessions) {
            throw new Error(`已达 ${maxSessions} 个会话，请先删除一个会话。`);
        }

        const id = newId();
        const session = { id, title: "", lastRound: last, revision: 0, updatedAt: Date.now() };
        // 分叉前复核原会话版本和前缀完整性，不复制草稿及待处理问题
        if (source != null) {
            const original = await current(sessions, source);
            const prefix = await read(rounds.getAll(range(source.id, last)));
            if (last > original.lastRound || prefix.length !== last
                || prefix.some((round, index) => round.number !== index + 1 || !validRound(round))) {
                throw new Error("所选范围包含损坏的轮次，请从更早的回答分叉。");
            }
            session.title = `分支 · ${original.title}`;
            session.endpoint = original.endpoint;
            session.model = original.model;
            for (const record of prefix) {
                rounds.add({ ...record, sessionId: id });
            }
        }
        sessions.add(session);
        return id;
    });
}

/**
 * 在同一事务内删除摘要、草稿和全部轮次
 * @param {Session} session 要删除的会话
 * @returns {Promise<void>} 删除提交后完成
 */
export function removeSession(session) {
    return write(async (sessions, rounds) => {
        await current(sessions, session);
        sessions.delete(session.id);
        rounds.delete(range(session.id));
    });
}

/**
 * 更新指定的输入字段，保留请求期间输入的下一条草稿
 * @param {Session} session 提供会话 ID 和预期版本的摘要
 * @param {{draft?: Draft|null, pending?: PendingQuestion|null}} changes 省略字段保留原值，传入 null 清空字段
 * @returns {Promise<Session>}
 */
export function updateInput(session, changes) {
    return write(async sessions => {
        const stored = await current(sessions, session);
        if (changes.pending != null && stored.pending != null) {
            throw new Error("上一次请求尚未处理，请重新打开会话。");
        }
        Object.assign(stored, changes);
        sessions.put(stored);
        return stored;
    });
}

/**
 * 在同一事务内追加或替换末轮并清除待处理问题
 * @param {Session} session 提供会话 ID 和预期版本的摘要
 * @param {import("./agent-round.js").CompletedRound} round 已通过协议校验的完整回答
 * @param {number} maxRounds 页面允许保存的最大轮次
 * @returns {Promise<{session: Session, record: import("./agent-round.js").StoredRound}>} 提交后的摘要和记录
 */
export function saveRound(session, round, maxRounds) {
    return write(async (sessions, rounds) => {
        const stored = await current(sessions, session);
        const pending = stored.pending;
        if (pending == null || pending.id !== session.pending?.id || !validRound(round)) {
            throw new Error("本轮记录不完整或已更改。");
        }
        const number = pending.editing ? stored.lastRound : stored.lastRound + 1;
        if (number < 1 || number > maxRounds) {
            throw new Error("会话轮次已达上限。");
        }

        const record = { ...round, sessionId: stored.id, number };
        if (pending.editing) {
            rounds.put(record);
        } else {
            rounds.add(record);
        }
        stored.lastRound = number;
        stored.endpoint = pending.endpoint;
        stored.model = pending.model;
        // 仅在会话还没有标题时使用问题摘要，保留分支名称
        if (stored.title === "") {
            stored.title = round.userText.trim().replace(/\s+/g, " ").slice(0, 32);
        }
        stored.updatedAt = Date.now();
        stored.revision++;
        stored.pending = null;
        sessions.put(stored);
        return { session: stored, record };
    });
}

/**
 * 删除最后一整轮，保留空会话及输入草稿
 * @param {Session} session 当前会话摘要
 * @returns {Promise<Session>} 递增版本后的会话摘要
 */
export function removeLastRound(session) {
    return write(async (sessions, rounds) => {
        const stored = await current(sessions, session);
        if (stored.lastRound === 0 || stored.pending != null) {
            throw new Error("当前无法删除最后一轮。");
        }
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