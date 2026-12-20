export const maxSessions = 20;
export const maxRounds = 20;

const databaseName = `deviceStatusBeacon.agent:${location.pathname.toLowerCase().replace(/\/$/, "")}`;
let database;

// 会话摘要和轮次分开存储，切换到指定会话时再读取完整消息
export function openDatabase() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(databaseName, 1);
        request.onupgradeneeded = () => {
            request.result.createObjectStore("sessions", { keyPath: "id" });
            request.result.createObjectStore("rounds", { keyPath: ["sessionId", "number"] });
        };
        request.onsuccess = () => {
            database = request.result;
            database.onversionchange = () => database.close();
            resolve();
        };
        request.onerror = () => reject(request.error);
    });
}

function read(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

// 只在事务内等待 IndexedDB 请求，所有写入提交后再通知页面更新
async function write(action) {
    const transaction = database.transaction(["sessions", "rounds"], "readwrite");
    const completion = new Promise((resolve, reject) => {
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
    });
    try {
        const result = await action(transaction.objectStore("sessions"), transaction.objectStore("rounds"));
        await completion;
        return result;
    } catch (error) {
        if (!transaction.error) {
            try {
                transaction.abort();
            } catch {
                // 事务可能已由浏览器中止
            }
        }
        await completion.catch(() => { });
        throw error;
    }
}

// 局域网 HTTP 页面也可通过浏览器随机数生成本地记录标识
export function newId() {
    return crypto.getRandomValues(new Uint32Array(4)).join("-");
}

function range(id, last = Infinity) {
    return IDBKeyRange.bound([id, 0], [id, last]);
}

export async function listSessions() {
    const sessions = await read(database.transaction("sessions").objectStore("sessions").getAll());
    return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
}

// 使用浏览器独占锁保护整个查看期，缺少 Web Locks 时仍检查每次写入的版本
export async function lockSession(id) {
    if (!navigator.locks) {
        return () => { };
    }

    return new Promise((resolve, reject) => {
        navigator.locks.request(`${databaseName}:${id}`, { ifAvailable: true }, lock => {
            if (!lock) {
                resolve(null);
                return;
            }
            return new Promise(release => resolve(release));
        }).catch(reject);
    });
}

async function current(sessions, session) {
    const stored = await read(sessions.get(session.id));
    if (!stored || stored.revision !== session.revision) {
        throw new Error("会话已被删除或修改，请重新打开。");
    }
    return stored;
}

// 检查首尾消息和每一批调用的配对关系，防止把损坏的记录继续发给模型
export function validRound(round) {
    const messages = round?.modelMessages;
    if (!Array.isArray(messages) || messages.length < 2 || messages[0]?.role !== "user"
        || !hasText(messages[0].content) || !hasText(round.userText)
        || !Number.isFinite(Date.parse(round.receivedAt)) || !Number.isFinite(Date.parse(round.completedAt))
        || !Array.isArray(round.toolSteps)) {
        return false;
    }

    let stepCount = 0;
    for (let i = 1; i < messages.length; i++) {
        const message = messages[i];
        if (message?.role !== "assistant") {
            return false;
        }
        const calls = message.tool_calls ?? [];
        if (!Array.isArray(calls)) {
            return false;
        }
        if (!calls.length) {
            return i === messages.length - 1 && hasText(message.content) && stepCount === round.toolSteps.length;
        }

        const ids = new Set();
        for (const call of calls) {
            const step = round.toolSteps[stepCount++];
            if (!hasText(call?.id) || ids.has(call.id) || call.type !== "function"
                || !hasText(call.function?.name) || typeof call.function.arguments !== "string"
                || step?.toolCallId !== call.id || typeof step.success !== "boolean") {
                return false;
            }
            ids.add(call.id);
        }
        while (ids.size) {
            const tool = messages[++i];
            if (tool?.role !== "tool" || !hasText(tool.content) || !ids.delete(tool.tool_call_id)) {
                return false;
            }
        }
    }
    return false;
}

function hasText(value) {
    return typeof value === "string" && value.trim().length > 0;
}

// 按实际轮次填充空位，缺失的记录不能让后续轮次前移
export async function loadSession(id) {
    const transaction = database.transaction(["sessions", "rounds"]);
    const [session, records] = await Promise.all([
        read(transaction.objectStore("sessions").get(id)),
        read(transaction.objectStore("rounds").getAll(range(id)))
    ]);
    if (!session) {
        throw new Error("此会话已被删除，请选择其他会话。");
    }

    const rounds = Array(session.lastRound).fill(null);
    for (const record of records) {
        if (validRound(record)) {
            rounds[record.number - 1] = record;
        }
    }
    return { session, rounds };
}

// 分叉在同一事务内复核原会话及容量，并复制选中回答之前的完整记录
export function createSession(source = null, last = 0) {
    return write(async (sessions, rounds) => {
        if (await read(sessions.count()) >= maxSessions) {
            throw new Error("已达 20 个会话，请先删除一个会话。");
        }

        const id = newId();
        const session = { id, title: "", lastRound: last, revision: 0, updatedAt: Date.now() };
        if (source) {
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

export function removeSession(session) {
    return write(async (sessions, rounds) => {
        await current(sessions, session);
        sessions.delete(session.id);
        rounds.delete(range(session.id));
    });
}

// 保存草稿或待处理问题时只更新摘要，保留请求期间输入的下一条草稿
export function updateInput(session, changes) {
    return write(async sessions => {
        const stored = await current(sessions, session);
        if (changes.pending && stored.pending) {
            throw new Error("上一次请求尚未处理，请重新打开会话。");
        }
        Object.assign(stored, changes);
        sessions.put(stored);
        return stored;
    });
}

// 只允许追加或替换末轮，保存完整回答和清除待处理问题必须同时成功
export function saveRound(session, round) {
    return write(async (sessions, rounds) => {
        const stored = await current(sessions, session);
        const pending = stored.pending;
        if (!pending || pending.id !== session.pending?.id || !validRound(round)) {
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
        stored.title ||= round.userText.trim().replace(/\s+/g, " ").slice(0, 32);
        stored.updatedAt = Date.now();
        stored.revision++;
        stored.pending = null;
        sessions.put(stored);
        return { session: stored, record };
    });
}

export function removeLastRound(session) {
    return write(async (sessions, rounds) => {
        const stored = await current(sessions, session);
        if (!stored.lastRound || stored.pending) {
            throw new Error("当前无法删除最后一轮。");
        }
        rounds.delete([stored.id, stored.lastRound]);
        stored.lastRound--;
        stored.revision++;
        stored.updatedAt = Date.now();
        if (!stored.lastRound) {
            stored.title = "";
        }
        sessions.put(stored);
        return stored;
    });
}