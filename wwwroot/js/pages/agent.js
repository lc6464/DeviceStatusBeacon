import { createButton, createElement } from "../components/dom.js";
import { getErrorMessage } from "../components/problem-details.js";
import { AgentStore, maxSessions, newId } from "../components/agent-store.js";
import { getHistory } from "../components/agent-round.js";
import { requestRound } from "../components/agent-chat.js";
import {
    renderHistory, renderRound, renderSessions, sessionTitle, toolProgress
} from "../components/agent-render.js";
import { AgentSettings } from "../components/agent-settings.js";

// 读取当前用户的对话接口配置和防伪令牌
const root = /** @type {HTMLElement} */ (document.querySelector(".agent-page"));
const { userId, agentApiUrl, requestVerificationToken } = root.dataset;
const api = { agentApiUrl, requestVerificationToken };
// 从 Razor Pages 读取与服务端共用的限制，发送前即可提示历史超限
const maxRounds = Number(root.dataset.maxRounds);
const historyLimits = {
    maxHistoryMessages: Number(root.dataset.maxHistoryMessages),
    maxHistoryCharacters: Number(root.dataset.maxHistoryCharacters)
};

// 绑定模型设置、会话列表和消息输入区的控件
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
/** 当前页面是否能通过 Web Locks 独占会话 */
const canLockSession = navigator.locks != null;
/** 按页面路径区分的会话数据库名称 */
const databaseName = `deviceStatusBeacon.agent:${location.pathname.toLowerCase().replace(/\/$/, "")}`;
/** 当前标签页上次选中会话的存储键 */
const activeKey = "deviceStatusBeacon.agent.activeSession";

/** @type {AgentStore|null} 本地会话存储，数据库打开成功后才可使用 */
let store = null;
/** @type {import("../components/agent-store.js").SessionSummary[]} 按最近更新时间倒序排列的会话摘要 */
let sessions = [];
/** @type {import("../components/agent-store.js").LoadedSession|null} 当前会话，尚未加载或已被占用时为 null */
let activeSession = null;

/** @type {(() => void)|null} 切换会话或导航离开当前文档时调用的独占锁释放函数 */
let releaseLock = null;
/** @type {AbortController|null} 仅在本轮请求期间有效 */
let controller = null;
/** 是否正在执行会话操作，包括等待模型回答和保存结果 */
let busy = false;
/** 当前输入是否用于替换最后一轮提问 */
let editing = false;
/** @type {Promise<unknown>} 最近一次草稿写入的完成信号 */
let draftWrite = Promise.resolve();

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
 * 执行会话操作，忙碌时跳过新操作
 * @param {() => Promise<void>} operation 页面空闲时执行的操作
 * @returns {Promise<void>} 操作结束或因忙碌跳过时完成
 */
async function run(operation) {
    if (busy) {
        return;
    }
    // 先暂停会话切换和输入，再等待上一次草稿写入结束
    // 请求期间允许继续输入，草稿写入独立于会话操作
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

/** 根据会话容量、完整性和请求进度更新页面控件 */
function updateControls() {
    const summary = activeSession?.summary ?? null;
    const damaged = activeSession?.damaged ?? false;
    const full = sessions.length >= maxSessions;
    const requesting = controller != null;
    // 达到上限时仅限制追加，编辑末轮仍可重新发送
    const limit = summary != null && summary.lastRound >= maxRounds && !editing;
    // 区分正在等待的请求和需要用户处理的遗留问题
    const unresolved = summary?.pending != null && !requesting;

    create.disabled = busy || full || store == null;
    remove.disabled = busy || summary == null;
    list.inert = busy;
    providerPanel.inert = busy;
    document.getElementById("agent-count").textContent = `${sessions.length} / ${maxSessions}`;
    document.getElementById("agent-limit").hidden = !full;
    editBanner.hidden = !editing || requesting;
    document.getElementById("agent-round-count").textContent = summary == null ? "" : `${summary.lastRound} / ${maxRounds} 轮`;
    document.getElementById("agent-title").textContent = summary == null ? "请选择会话" : sessionTitle(summary);
    modelLabel.textContent = settings.modelLabel(summary);

    // 等待回答时允许填写下一条草稿，提交结果或切换会话时暂停输入
    input.disabled = summary == null;
    input.inert = busy && !requesting;
    input.readOnly = damaged || limit;
    submit.disabled = busy || summary == null || damaged || limit || unresolved || input.value.trim() === "";
    submit.textContent = editing ? "重新发送" : "发送";
    submit.hidden = requesting;
    stop.hidden = !requesting;
    stop.disabled = controller?.signal.aborted === true;
    notice.inert = busy;
    // 禁用忙碌期间的轮次操作，会话名额用尽时额外禁用分叉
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

/** 渲染当前会话并绑定示例提问、分叉及末轮操作 */
function renderChat() {
    const { summary, rounds, damaged } = activeSession;
    // 损坏会话没有可展示的轮次时仅保留只读提示，避免空会话的示例操作写入草稿
    if (damaged && rounds.length === 0) {
        chat.replaceChildren();
        return;
    }

    // 仅为完整且没有待处理问题的会话提供末轮编辑与删除操作
    const canEdit = !damaged && summary.pending == null;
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

/** 按损坏、待处理问题和轮次上限的优先级显示会话提示 */
function sessionNotice() {
    const { summary, damaged } = activeSession;
    if (damaged) {
        showNotice("会话存在缺失或损坏的轮次，已设为只读。可从损坏前的回答分叉，或删除整个会话。");
    } else if (summary.pending != null) {
        showNotice("上次请求未完成，请选择恢复或丢弃上次的问题。",
            createButton({ text: "恢复上次问题", className: "agent-action" }, () => run(() => resolvePending(true))),
            createButton({ text: "丢弃上次问题", className: "agent-action" }, () => run(() => resolvePending(false))));
    } else if (summary.lastRound >= maxRounds && !editing) {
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
    // 先按列表检查剩余名额，写入时再以数据库中的实际数量为准
    if (sessions.length >= maxSessions) {
        throw new Error("已达会话数量上限，请先删除一个会话。");
    }
    const id = await store.createSession(last > 0 ? activeSession.summary : null, last);
    await selectSession(id);
    if (last > 0) {
        report(`已复制前 ${last} 轮，对原会话的修改不会影响此分支。`);
    }
}

/** 释放会话锁并清除当前会话及编辑状态 */
function closeSession() {
    releaseLock?.();
    releaseLock = null;
    activeSession = null;
    editing = false;
}

/**
 * 释放原会话并打开目标会话，目标不存在时选择最近更新的会话
 * @param {string|null} id 优先打开的会话 ID
 */
async function selectSession(id) {
    // 释放原会话的锁并清空显示内容
    // 打开目标会话失败时也不能继续操作原会话
    closeSession();
    input.value = "";
    report();
    showNotice();
    chat.replaceChildren();
    sessions = await store.listSessions();
    // 优先选择指定会话，找不到时改选最近更新的会话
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
    // 在支持 Web Locks 的环境中先尝试独占会话
    // 被其他标签页占用时只显示重试入口，不加载会话内容
    if (canLockSession) {
        releaseLock = await store.tryLockSession(id);
        if (releaseLock == null) {
            sessionPanel.open = true;
            showNotice("此会话已在其他标签页打开。关闭或切换该页面的会话后重试。",
                createButton({ text: "重新打开", className: "agent-action" }, () => run(() => selectSession(id))));
            return;
        }
    }

    try {
        activeSession = await store.loadSession(id);
        sessionStorage.setItem(activeKey, id);

        // 仅在独占会话后自动恢复未完成的问题
        // 未持有锁时，其他标签页可能仍在等待回答
        if (activeSession.summary.pending != null && !activeSession.damaged && releaseLock != null) {
            // 仅在草稿为空时自动恢复，否则保留两份输入供用户选择
            const { draft } = activeSession.summary;
            if (draft == null || draft.text === "") {
                await restoreQuestion();
            }
            report("上次请求中断，未保存回答。模型可能已计费，请确认后再发送。", true);
        }
    } catch (error) {
        // 打开会话失败时立即释放已取得的锁，交由外层显示原始错误
        closeSession();
        throw error;
    }

    // 恢复草稿原文，仅在轮次版本一致时恢复末轮编辑状态
    // 末轮变动后直接重发旧草稿可能覆盖另一条回答
    const { draft, revision } = activeSession.summary;
    input.value = draft?.text ?? "";
    editing = draft?.editing === true && draft.revision === revision && !activeSession.damaged;
    sessionPanel.open = !compact.matches;
    renderList(id);
    renderChat();
    sessionNotice();
}

/** 确认后删除当前会话并重新选择会话 */
async function deleteSession() {
    if (!confirm(`删除「${sessionTitle(activeSession.summary)}」及其全部记录和草稿？此操作无法撤销。`)) {
        return;
    }
    await store.removeSession(activeSession.summary);
    await selectSession(null);
}

/** 确认后删除最后一轮并重新加载会话 */
async function deleteRound() {
    if (!confirm("删除最后一个问题、回答和相关工具记录？此操作无法撤销。")) {
        return;
    }
    // 删除整轮后重新读取摘要，按新的轮次版本判断草稿能否继续编辑
    await store.removeLastRound(activeSession.summary);
    await selectSession(activeSession.summary.id);
}

/** 保存当前输入原文和编辑状态，输入清空时移除草稿 */
function saveDraft() {
    const draft = input.value !== "" ? { text: input.value, editing, revision: activeSession.summary.revision } : null;
    // 记录最近一次写入的完成状态，供切换会话和提交回答前等待
    // 不使用异步返回的摘要替换页面上的当前会话
    draftWrite = store.updateSessionInput(activeSession.summary, { draft }).catch(() => report("草稿保存失败，请检查浏览器存储空间。", true));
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

/** 将待处理问题恢复为草稿并清除请求记录 */
async function restoreQuestion() {
    const { summary } = activeSession;
    // 恢复原始输入及其编辑状态
    const { text, editing, revision } = summary.pending;
    activeSession.summary = await store.updateSessionInput(summary, { draft: { text, editing, revision }, pending: null });
}

/**
 * 由用户确认如何处理未完成的问题
 * @param {boolean} restore 是否用旧问题覆盖当前草稿，否则仅丢弃旧问题
 */
async function resolvePending(restore) {
    if (!confirm(restore ? "用上次未完成的问题替换当前草稿？" : "丢弃上次未完成的问题？")) {
        return;
    }
    // 恢复时替换当前草稿，丢弃时仅清除待处理问题
    if (restore) {
        await restoreQuestion();
    } else {
        await store.updateSessionInput(activeSession.summary, { pending: null });
    }
    await selectSession(activeSession.summary.id);
}

/**
 * 校验模型设置，已有轮次只能使用会话绑定的接口和模型
 * @returns {import("../components/agent-settings.js").Provider|null} 可发送的配置，需要用户处理时返回 null
 */
function prepareProvider() {
    const { summary } = activeSession;
    // 先保存设置再校验输入，确保接口地址变更后旧密钥已经清除
    const provider = settings.save();
    modelLabel.textContent = settings.modelLabel(summary);
    const invalid = settings.firstInvalidField();
    if (invalid != null) {
        providerPanel.open = true;
        report("请先填写接口地址、模型名称和 API Key。", true);
        // 提前解除设置面板的交互限制，让首个无效控件能够获得焦点
        providerPanel.inert = false;
        invalid.focus();
        return null;
    }
    // 阻止将已有会话的历史直接发往其他接口或模型
    if (summary.lastRound > 0 && (summary.endpoint !== provider.endpoint || summary.model !== provider.model)) {
        showNotice("此会话绑定了其他接口或模型。请新建会话，或恢复原配置后继续。",
            createButton({ text: "恢复原配置", className: "agent-action" }, () => {
                settings.restore(summary);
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
    // 只移除空会话提示或被替换的末轮节点
    // 请求失败时仍可从已保存的轮次重建对话
    if (activeSession.rounds.length === 0 || replaceLast) {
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
    // 在替换节点前记录用户是否停留在底部附近，避免打断向上翻阅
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
 * @param {boolean} stopped 是否主动停止
 * @param {unknown} error 请求失败原因
 */
async function restoreInput(stopped, error) {
    try {
        // 输入框为空时先保存草稿，再将原问题和编辑状态回填到页面
        // 已有新输入时保留待处理问题，由用户决定是否覆盖草稿
        if (input.value === "") {
            await restoreQuestion();
            input.value = activeSession.summary.draft.text;
            editing = activeSession.summary.draft.editing;
        }
    } finally {
        // 移除中断的回答预览，恢复草稿时发生冲突也要显示原有历史
        renderChat();
    }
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
        saved = await store.saveRound(activeSession.summary, round);
    } catch (error) {
        // 用完整回答替换进度预览，保留复制和重新加载入口
        preview.replaceWith(renderRound(round));
        showNotice("回答未能保存，请在离开前复制内容。",
            createButton({ text: "重新加载", className: "agent-action" }, () => run(() => selectSession(activeSession.summary.id))));
        report(getErrorMessage(error, "请检查浏览器存储权限和剩余空间。"), true);
        return;
    }

    // 仅在事务提交后更新对应轮次，并将会话移至列表首位
    // 存储序号从 1 开始，数组下标从 0 开始
    activeSession.summary = saved.summary;
    activeSession.rounds[saved.record.number - 1] = saved.record;
    sessions = [saved.summary, ...sessions.filter(item => item.id !== saved.summary.id)];
    renderList(saved.summary.id);
    renderChat();
    sessionNotice();
    report(replaced ? "已替换最后一轮。" : "回答已保存。");
}

/** 结束请求并等待输入区的草稿保存完成 */
async function finishRequest() {
    // 退出请求状态并暂停输入，防止等待草稿写入时又产生新草稿
    controller = null;
    updateControls();
    await draftWrite;
}

/** 发送当前问题并在收到完整回答后保存本轮记录 */
async function send() {
    const provider = prepareProvider();
    if (provider == null) {
        return;
    }

    // 编辑重发时排除原末轮，历史超限时保留输入并停止发送
    const { rounds } = activeSession;
    const history = getHistory(editing ? rounds.slice(0, -1) : rounds, historyLimits);
    // 记录发送时的轮次版本和独立请求标识，供保存回答时核对
    const pending = {
        id: newId(), text: input.value, editing, revision: activeSession.summary.revision,
        endpoint: provider.endpoint, model: provider.model
    };
    // 先保存待处理问题，成功后再清空输入框并发起请求
    activeSession.summary = await store.updateSessionInput(activeSession.summary, { pending, draft: null });
    const round = { userText: pending.text, toolExecutions: [] };
    controller = new AbortController();
    const { signal } = controller;
    let preview = startPreview(round, pending.editing);
    let completed;
    try {
        // 按事件更新进度文字和工具记录，保留每次替换后的预览节点
        completed = await requestRound(api, provider, history, round, signal, (text, toolName) => {
            if (toolName != null) {
                report(toolProgress(toolName));
            } else if (text != null && text !== "") {
                report(text);
            }
            preview = refreshPreview(preview, round);
        });
        // 在请求返回后再次检查停止信号，避免提交已取消的回答
        signal.throwIfAborted();
    } catch (error) {
        await finishRequest();
        await restoreInput(signal.aborted, error);
        return;
    }

    await finishRequest();
    // 单独处理完整回答的保存结果，避免把写入失败当成请求中断
    await commitAnswer(completed, preview, pending.editing);
}

// 表单内的输入事件统一保存配置并更新当前模型说明
providerPanel.addEventListener("input", () => {
    settings.save();
    modelLabel.textContent = settings.modelLabel(activeSession?.summary ?? null);
});
remove.addEventListener("click", () => run(deleteSession));
create.addEventListener("click", () => run(() => newSession()));
document.getElementById("agent-cancel-edit").addEventListener("click", () => setInput(""));
input.addEventListener("input", () => {
    saveDraft();
    updateControls();
});
// 通过表单处理回车发送，保留 Shift 换行和输入法选词操作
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
        // 将焦点移回输入框，校验失败时保留设置面板内的焦点
        if (!providerPanel.contains(document.activeElement)) {
            input.focus();
        }
    }
});
stop.addEventListener("click", () => {
    controller?.abort();
    stop.disabled = true;
});

// 导航离开当前文档时取消请求并释放锁，切换标签页或窗口失焦时继续持锁
window.addEventListener("pagehide", () => {
    controller?.abort();
    releaseLock?.();
});
// 从往返缓存恢复时重新加载页面，重新申请锁并读取最新会话
window.addEventListener("pageshow", event => {
    if (event.persisted) {
        location.reload();
    }
});
// 回到标签页时刷新其他页面可能已修改的会话列表
window.addEventListener("focus", async () => {
    if (busy || store == null) {
        return;
    }
    try {
        const latest = await store.listSessions();
        // 读取期间若已开始会话操作，放弃本次刷新结果
        if (!busy) {
            sessions = latest;
            renderList(activeSession?.summary.id);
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
    // 恢复模型设置，未填写密钥时展开面板
    settings.load();
    providerPanel.open = !settings.hasKey;

    // 打开数据库后恢复当前标签页的选择，尚无会话时创建空会话
    store = await AgentStore.open(databaseName, maxRounds);
    sessions = await store.listSessions();
    if (sessions.length > 0) {
        await selectSession(sessionStorage.getItem(activeKey));
    } else {
        await newSession();
    }
});