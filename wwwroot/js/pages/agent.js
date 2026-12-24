import { createButton, createElement } from "../components/dom.js";
import { getErrorMessage } from "../components/problem-details.js";
import {
    maxSessions, newId, openDatabase, listSessions, lockSession, loadSession,
    createSession, removeSession, removeLastRound, updateInput, saveRound
} from "../components/agent-store.js";
import { getHistory } from "../components/agent-round.js";
import { requestRound } from "../components/agent-chat.js";
import {
    renderHistory, renderRound, renderSessions, sessionTitle, toolProgress
} from "../components/agent-render.js";
import { AgentSettings } from "../components/agent-settings.js";

const root = /** @type {HTMLElement} */ (document.querySelector(".agent-page"));
const { userId, agentApiUrl, requestVerificationToken } = root.dataset;
const api = { agentApiUrl, requestVerificationToken };
// 从 Razor Pages 读取与服务端共用的限制，发送前即可提示历史超限
const maxRounds = Number(root.dataset.maxRounds);
const historyLimits = {
    maxHistoryMessages: Number(root.dataset.maxHistoryMessages),
    maxHistoryCharacters: Number(root.dataset.maxHistoryCharacters)
};

const settings = new AgentSettings(userId);
const providerPanel = /** @type {HTMLDetailsElement} */ (document.getElementById("agent-provider"));
const modelLabel = document.getElementById("agent-model-label");
const list = document.getElementById("agent-session-list");
const sessionPanel = list.closest("details");
const create = /** @type {HTMLButtonElement} */ (document.getElementById("agent-new-session"));
const remove = /** @type {HTMLButtonElement} */ (document.getElementById("agent-delete-session"));
const chat = document.getElementById("agent-chat");
const composer = /** @type {HTMLFormElement} */ (document.getElementById("agent-composer"));
const input = /** @type {HTMLTextAreaElement} */ (document.getElementById("agent-message"));
const submit = /** @type {HTMLButtonElement} */ (composer.querySelector('button[type="submit"]'));
const stop = /** @type {HTMLButtonElement} */ (document.getElementById("agent-stop"));
const notice = /** @type {HTMLElement} */ (composer.querySelector(".agent-notice"));
const editBanner = /** @type {HTMLElement} */ (composer.querySelector(".agent-edit"));
const status = composer.querySelector('[role="status"]');

const compact = matchMedia("(max-width: 52em)");
const canLockSession = window.isSecureContext && navigator.locks != null;
const activeKey = "deviceStatusBeacon.agent.activeSession";

/** @type {import("../components/agent-store.js").Session[]} */
let sessions = [];
/** @type {import("../components/agent-store.js").Session|null} */
let session = null;
/** @type {(import("../components/agent-round.js").StoredRound|null)[]} */
let rounds = [];

/** @type {(() => void)|null} 切换会话或离开页面时释放独占锁 */
let releaseLock = null;
/** @type {AbortController|null} 仅在本轮请求期间有效 */
let controller = null;
let busy = false;
let editing = false;
let damaged = false;
/** @type {Promise<unknown>} 只等待最近一次草稿写入结束，忽略返回的会话摘要 */
let draftWrite = Promise.resolve();
let storageReady = false;

/**
 * 更新输入区状态文字及错误样式
 * @param {string} [text] 状态说明，省略时清空
 * @param {boolean} [error] 是否显示为错误
 */
function report(text = "", error = false) {
    status.textContent = text;
    status.classList.toggle("agent-error", error);
}

/**
 * 串行处理会话操作，发送期间仍允许独立保存草稿
 * @param {() => Promise<void>} operation 页面空闲时执行的操作
 * @returns {Promise<void>} 操作结束或因忙碌跳过时完成
 */
async function run(operation) {
    if (busy) {
        return;
    }
    busy = true;
    updateControls();
    try {
        await draftWrite;
        await operation();
    } catch (error) {
        report(getErrorMessage(error, "无法读写本地会话，请检查浏览器存储权限和剩余空间。"), true);
    } finally {
        busy = false;
        updateControls();
    }
}

// 发送期间仍可输入新草稿，切换会话及提交结果时暂停编辑
function updateControls() {
    const full = sessions.length >= maxSessions;
    const requesting = controller != null;
    const limit = session != null && session.lastRound >= maxRounds && !editing;
    const unresolved = session?.pending != null && !requesting;

    create.disabled = busy || full || !storageReady;
    remove.disabled = busy || session == null;
    list.inert = busy;
    providerPanel.inert = busy;
    document.getElementById("agent-count").textContent = `${sessions.length} / ${maxSessions}`;
    document.getElementById("agent-limit").hidden = !full;
    editBanner.hidden = !editing || requesting;
    document.getElementById("agent-round-count").textContent = session == null ? "" : `${session.lastRound} / ${maxRounds} 轮`;
    document.getElementById("agent-title").textContent = session == null ? "请选择会话" : sessionTitle(session);
    modelLabel.textContent = settings.modelLabel(session);

    input.disabled = session == null;
    input.inert = busy && !requesting;
    input.readOnly = damaged || limit;
    submit.disabled = busy || session == null || damaged || limit || unresolved || input.value.trim() === "";
    submit.textContent = editing ? "重新发送" : "发送";
    submit.hidden = requesting;
    stop.hidden = !requesting;
    stop.disabled = controller?.signal.aborted === true;
    notice.inert = busy;
    for (const button of chat.querySelectorAll("button")) {
        button.disabled = busy || (button.dataset.action === "fork" && full);
    }
}

/**
 * 刷新列表并绑定会话切换操作
 * @param {string} [active] 当前选中的会话 ID
 */
function renderList(active) {
    renderSessions(list, sessions, active, id => run(() => selectSession(id)));
}

// 已损坏的会话或仍有待处理问题的会话不能修改末轮
function renderChat() {
    const canEdit = !damaged && session.pending == null;
    renderHistory(chat, rounds, canEdit, {
        suggest: question => {
            if (input.value === "" || confirm("用示例问题替换当前草稿？")) {
                setInput(question);
            }
        },
        fork: number => run(() => newSession(number)),
        edit: text => {
            if (input.value === "" || input.value === text || confirm("用最后一个问题替换当前草稿？")) {
                setInput(text, true);
            }
        },
        remove: () => run(deleteRound)
    });
}

/**
 * 替换当前会话的操作提示，不影响页面常驻警告
 * @param {string} [text] 提示文字，省略时隐藏
 * @param {...HTMLButtonElement} actions 与提示关联的操作按钮
 */
function showNotice(text = "", ...actions) {
    notice.hidden = text === "";
    notice.replaceChildren(text, ...actions);
}

// 优先提示损坏和未完成的问题，处理后再提示轮次限制
function sessionNotice() {
    if (damaged) {
        showNotice("会话存在缺失或损坏的轮次，已设为只读。可从损坏前的回答分叉，或删除整个会话。");
    } else if (session.pending != null) {
        showNotice("上次请求未完成，请选择恢复或丢弃上次的问题。",
            createButton({ text: "恢复上次问题", className: "agent-action" }, () => run(() => resolvePending(true))),
            createButton({ text: "丢弃上次问题", className: "agent-action" }, () => run(() => resolvePending(false))));
    } else if (session.lastRound >= maxRounds && !editing) {
        showNotice(`本会话已满 ${maxRounds} 轮。可编辑或删除最后一轮，也可以新建会话。`);
    } else {
        showNotice();
    }
}

/**
 * 新建并选中会话
 * @param {number} [last] 分叉时包含的最后一轮序号，零表示创建空会话
 */
async function newSession(last = 0) {
    if (sessions.length >= maxSessions) {
        throw new Error("已达会话数量上限，请先删除一个会话。");
    }
    const id = await createSession(last > 0 ? session : null, last);
    await selectSession(id);
    if (last > 0) {
        report(`已复制前 ${last} 轮，对原会话的修改不会影响此分支。`);
    }
}

/**
 * 释放原会话并打开目标会话，目标不存在时选择最近更新的会话
 * @param {string|null} id 优先打开的会话 ID
 */
async function selectSession(id) {
    releaseLock?.();
    releaseLock = null;
    session = null;
    rounds = [];
    damaged = editing = false;
    input.value = "";
    report();
    showNotice();
    chat.replaceChildren();
    sessions = await listSessions();
    if (!sessions.some(item => item.id === id)) {
        id = sessions[0]?.id;
    }
    if (id == null) {
        sessionPanel.open = true;
        renderList();
        chat.append(createElement("p", { className: "subtext", text: "暂无会话，请新建会话。" }));
        return;
    }

    renderList(id);
    if (canLockSession) {
        releaseLock = await lockSession(id);
        if (releaseLock == null) {
            sessionPanel.open = true;
            showNotice("此会话已在其他标签页打开。关闭或切换该页面的会话后重试。",
                createButton({ text: "重新打开", className: "agent-action" }, () => run(() => selectSession(id))));
            return;
        }
    }

    // 读取失败时重试一次，避免把短暂的存储故障判作记录损坏
    const loaded = await loadSession(id).catch(() => loadSession(id));
    session = loaded.session;
    rounds = loaded.rounds;
    sessionStorage.setItem(activeKey, id);
    damaged = rounds.includes(null) || session.lastRound !== rounds.length;
    // 仅在独占会话后自动恢复未完成的问题
    // 未持有锁时，其他标签页可能仍在等待回答
    if (session.pending != null && !damaged && releaseLock != null) {
        await recoverQuestion();
        report("上次请求中断，未保存回答。模型可能已计费，请确认后再发送。", true);
    }
    input.value = session.draft?.text ?? "";
    editing = session.draft?.editing === true && session.draft.revision === session.revision && !damaged;
    sessionPanel.open = !compact.matches;
    renderList(id);
    renderChat();
    sessionNotice();
}

// 确认后删除整个会话，再选择最近更新的剩余会话
async function deleteSession() {
    if (!confirm(`删除「${sessionTitle(session)}」及其全部记录和草稿？此操作无法撤销。`)) {
        return;
    }
    await removeSession(session);
    await selectSession(null);
}

// 删除末轮后重新加载会话，按新版本判断草稿能否继续编辑
async function deleteRound() {
    if (!confirm("删除最后一个问题、回答和相关工具记录？此操作无法撤销。")) {
        return;
    }
    await removeLastRound(session);
    await selectSession(session.id);
}

// 逐次排队写入输入框原文，保留空白和换行，清空输入框时一并移除草稿
function saveDraft() {
    const draft = input.value !== "" ? { text: input.value, editing, revision: session.revision } : null;
    draftWrite = updateInput(session, { draft }).catch(() => report("草稿保存失败，请检查浏览器存储空间。", true));
}

/**
 * 替换并保存草稿，将光标移到文本末尾
 * @param {string} text 保留换行和空白的输入原文
 * @param {boolean} [edit] 是否编辑最后一轮
 */
function setInput(text, edit = false) {
    input.value = text;
    editing = edit;
    saveDraft();
    sessionNotice();
    updateControls();
    input.focus();
    input.setSelectionRange(text.length, text.length);
}

// 输入框没有新草稿时自动恢复旧问题，否则保留两份输入供用户选择
async function recoverQuestion() {
    const pending = session.pending;
    if (session.draft == null || session.draft.text === "") {
        session = await updateInput(session, { draft: pending, pending: null });
    }
}

/**
 * 由用户确认如何处理未完成的问题
 * @param {boolean} restore 是否用旧问题覆盖当前草稿，否则仅丢弃旧问题
 */
async function resolvePending(restore) {
    if (!confirm(restore ? "用上次未完成的问题替换当前草稿？" : "丢弃上次未完成的问题？")) {
        return;
    }
    const changes = restore ? { draft: session.pending, pending: null } : { pending: null };
    await updateInput(session, changes);
    await selectSession(session.id);
}

/**
 * 校验模型设置，已有轮次只能使用会话绑定的接口和模型
 * @returns {import("../components/agent-settings.js").Provider|null} 可发送的配置，需要用户处理时返回 null
 */
function prepareProvider() {
    const provider = settings.save();
    modelLabel.textContent = settings.modelLabel(session);
    const invalid = settings.firstInvalidField();
    if (invalid != null) {
        providerPanel.open = true;
        report("请先填写接口地址、模型名称和 API Key。", true);
        providerPanel.inert = false;
        invalid.focus();
        return null;
    }
    if (session.lastRound > 0 && (session.endpoint !== provider.endpoint || session.model !== provider.model)) {
        showNotice("此会话绑定了其他接口或模型。请新建会话，或恢复原配置后继续。",
            createButton({ text: "恢复原配置", className: "agent-action" }, () => {
                settings.restore(session);
                sessionNotice();
            }));
        return null;
    }
    return provider;
}

/**
 * 用预览替换空会话提示或原末轮，仅改变页面显示
 * @param {import("../components/agent-round.js").RoundPreview} round 待发送的轮次
 * @param {boolean} replaceLast 是否替换末轮预览
 * @returns {HTMLElement} 当前预览节点
 */
function startPreview(round, replaceLast) {
    input.value = "";
    editing = false;
    if (compact.matches) {
        providerPanel.open = false;
        sessionPanel.open = false;
    }
    showNotice();
    updateControls();
    if (rounds.length === 0 || replaceLast) {
        chat.lastElementChild?.remove();
    }
    const preview = renderRound(round);
    chat.append(preview);
    chat.scrollTop = chat.scrollHeight;
    report("正在发送");
    input.focus();
    if (compact.matches) {
        composer.scrollIntoView({ block: "nearest" });
    }
    return preview;
}

/**
 * 替换预览，仅在用户接近底部时跟随最新进度
 * @param {HTMLElement} preview 旧预览节点
 * @param {import("../components/agent-round.js").RoundPreview} round 最新进度
 * @returns {HTMLElement} 新预览节点
 */
function refreshPreview(preview, round) {
    const follow = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 64;
    const next = renderRound(round);
    preview.replaceWith(next);
    if (follow) {
        chat.scrollTop = chat.scrollHeight;
    }
    return next;
}

/**
 * 恢复中断的问题，已有新草稿时保留两份输入供用户选择
 * @param {import("../components/agent-store.js").PendingQuestion} pending 尚未提交的提问
 * @param {boolean} stopped 是否主动停止
 * @param {unknown} error 请求失败原因
 */
async function restoreInput(pending, stopped, error) {
    if (input.value === "") {
        input.value = pending.text;
        editing = pending.editing;
        session = await updateInput(session, { pending: null, draft: pending });
    }
    renderChat();
    sessionNotice();
    report(stopped ? "已停止，本轮未保存。" : getErrorMessage(error, "本轮未保存，请检查网络连接和模型配置。"), true);
}

/**
 * 整轮提交后再替换内存记录，写入失败时保留可复制的完整回答
 * @param {import("../components/agent-round.js").CompletedRound} round 已接收的轮次
 * @param {HTMLElement} preview 当前预览节点
 * @param {boolean} replaced 是否编辑重发
 */
async function commitAnswer(round, preview, replaced) {
    let saved;
    try {
        saved = await saveRound(session, round, maxRounds);
    } catch (error) {
        preview.replaceWith(renderRound(round));
        showNotice("回答未能保存，请在离开前复制内容。",
            createButton({ text: "重新加载", className: "agent-action" }, () => run(() => selectSession(session.id))));
        report(getErrorMessage(error, "请检查浏览器存储权限和剩余空间。"), true);
        return;
    }
    session = saved.session;
    rounds[saved.record.number - 1] = saved.record;
    sessions = [session, ...sessions.filter(item => item.id !== session.id)];
    renderList(session.id);
    renderChat();
    sessionNotice();
    report(replaced ? "已替换最后一轮。" : "回答已保存。");
}

// 在提交回答或恢复问题之前等待最后一次草稿写入，防止覆盖新输入
async function finishRequest() {
    controller = null;
    updateControls();
    await draftWrite;
}

// 按提问、预览和整轮提交的顺序处理一次发送
async function send() {
    const provider = prepareProvider();
    if (provider == null) {
        return;
    }

    // 编辑重发时排除原末轮，历史超限时保留输入并停止发送
    const history = getHistory(editing ? rounds.slice(0, -1) : rounds, historyLimits);
    const pending = {
        id: newId(), text: input.value, editing, revision: session.revision,
        endpoint: provider.endpoint, model: provider.model
    };
    // 先保存待处理问题，成功后再清空输入框并发起请求
    session = await updateInput(session, { pending, draft: null });
    const round = { userText: pending.text, toolExecutions: [] };
    controller = new AbortController();
    const { signal } = controller;
    let preview = startPreview(round, pending.editing);
    let completed;
    try {
        completed = await requestRound(api, provider, history, round, signal, (text, toolName) => {
            if (toolName != null) {
                report(toolProgress(toolName));
            } else if (text != null && text !== "") {
                report(text);
            }
            preview = refreshPreview(preview, round);
        });
        signal.throwIfAborted();
    } catch (error) {
        await finishRequest();
        await restoreInput(pending, signal.aborted, error);
        return;
    }

    await finishRequest();
    await commitAnswer(completed, preview, pending.editing);
}

// 表单内的输入事件统一保存配置并更新当前模型说明
providerPanel.addEventListener("input", () => {
    settings.save();
    modelLabel.textContent = settings.modelLabel(session);
});
remove.addEventListener("click", () => run(deleteSession));
create.addEventListener("click", () => run(() => newSession()));
document.getElementById("agent-cancel-edit").addEventListener("click", () => setInput(""));
input.addEventListener("input", () => {
    saveDraft();
    updateControls();
});
input.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        if (!submit.disabled) {
            composer.requestSubmit();
        }
    }
});
composer.addEventListener("submit", async event => {
    event.preventDefault();
    if (!submit.disabled) {
        await run(send);
        if (!providerPanel.contains(document.activeElement)) {
            input.focus();
        }
    }
});
stop.addEventListener("click", () => {
    controller?.abort();
    stop.disabled = true;
});

// 离开页面时释放会话，浏览器从往返缓存恢复后重新获取锁及最新记录
window.addEventListener("pagehide", () => {
    controller?.abort();
    releaseLock?.();
});
window.addEventListener("pageshow", event => {
    if (event.persisted) {
        location.reload();
    }
});
window.addEventListener("focus", async () => {
    if (busy || !storageReady) {
        return;
    }
    try {
        const latest = await listSessions();
        if (!busy) {
            sessions = latest;
            renderList(session?.id);
            updateControls();
        }
    } catch {
        report("无法刷新会话列表，请重新加载页面。", true);
    }
});

void run(async () => {
    // 独立展示跨标签页风险提示，切换会话或恢复草稿时保留提示
    if (!canLockSession) {
        document.getElementById("agent-insecure").hidden = window.isSecureContext;
        document.getElementById("agent-lock-warning").hidden = false;
    }
    settings.load();
    providerPanel.open = !settings.hasKey;
    await openDatabase();
    storageReady = true;
    sessions = await listSessions();
    if (sessions.length > 0) {
        await selectSession(sessionStorage.getItem(activeKey));
    } else {
        await newSession();
    }
});