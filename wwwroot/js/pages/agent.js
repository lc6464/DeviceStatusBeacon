import { createButton, createElement } from "../components/dom.js";
import { getErrorMessage } from "../components/problem-details.js";
import { AgentStore, maxSessions, newId } from "../components/agent-store.js";
import { getHistory } from "../components/agent-round.js";
import { requestRound } from "../components/agent-chat.js";
import {
    renderHistory, createRoundElement, renderSessions, getSessionTitle, formatToolProgress
} from "../components/agent-render.js";
import { AgentSettings } from "../components/agent-settings.js";
import { AgentComposer } from "./agent/composer.js";
import { AgentProviderForm } from "./agent/provider.js";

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
const providerForm = new AgentProviderForm(new AgentSettings(userId));
const sessionList = document.getElementById("agent-session-list");
const sessionPanel = sessionList.closest("details");
const newSessionButton = /** @type {HTMLButtonElement} */ (document.getElementById("agent-new-session"));
const deleteSessionButton = /** @type {HTMLButtonElement} */ (document.getElementById("agent-delete-session"));
const chatContainer = document.getElementById("agent-chat");
const composer = new AgentComposer({
    onInput: scheduleDraftSave,
    onCancelEdit: () => replaceDraft(""),
    onSubmit: async () => {
        await runSessionOperation(submitQuestion);
        // 校验失败时保留模型设置面板内的焦点，校验成功时聚焦输入区
        if (!providerForm.panel.contains(document.activeElement)) {
            composer.focus();
        }
    },
    onStop: () => requestController?.abort()
});

const compact = matchMedia("(max-width: 52em)");
/** 当前页面是否能通过 Web Locks 独占会话 */
const canLockSession = navigator.locks != null;
/** 按页面路径区分的会话数据库名称 */
const databaseName = `deviceStatusBeacon.agent:${location.pathname.toLowerCase().replace(/\/$/, "")}`;
/** 当前标签页上次选中会话的存储键 */
const activeKey = "deviceStatusBeacon.agent.activeSession";

/** 停止输入后等待保存的毫秒数 */
const draftSaveDelay = 400;
/** 连续输入时两次草稿保存之间的最长等待毫秒数 */
const maxDraftSaveDelay = 2000;

/** @type {AgentStore|null} 本地会话存储，数据库打开成功后才可使用 */
let store = null;
/** @type {import("../components/agent-store.js").SessionSummary[]} 按最近更新时间倒序排列的会话摘要 */
let sessions = [];
/** @type {import("../components/agent-store.js").LoadedSession|null} 当前会话，尚未加载或已被占用时为 null */
let activeSession = null;

/** @type {(() => void)|null} 切换会话或导航离开当前文档时调用的独占锁释放函数 */
let releaseSessionLock = null;
/** @type {AbortController|null} 仅在本轮请求期间有效 */
let requestController = null;
/** 是否正在执行会话操作，包括等待模型回答和保存结果 */
let isBusy = false;

/** @type {{timer: number, deadline: number, text: string}|null} 最近一次确认的输入及本批保存期限 */
let scheduledDraft = null;
/** @type {Promise<unknown>} 最近一次草稿写入的完成信号 */
let draftWrite = Promise.resolve();

/**
 * 执行会话操作，忙碌时跳过新操作
 * @param {() => Promise<void>} operation 页面空闲时执行的操作
 * @returns {Promise<void>} 操作结束或因忙碌跳过时完成
 */
async function runSessionOperation(operation) {
    if (isBusy) {
        return;
    }
    // 先暂停会话切换和输入，再提交尚未保存的草稿并等待写入结束
    // 请求期间允许继续输入，草稿写入独立于会话操作
    isBusy = true;
    updateControls();
    try {
        await flushDraft();
        await operation();
    } catch (error) {
        composer.showStatus(getErrorMessage(error, "无法读写本地会话，请检查浏览器存储权限和剩余空间。"), true);
    } finally {
        isBusy = false;
        updateControls();
    }
}

/** 根据会话容量、完整性和请求进度更新页面控件 */
function updateControls() {
    const summary = activeSession?.summary ?? null;
    const hasActiveSession = summary != null;
    const damaged = activeSession?.damaged ?? false;
    const full = sessions.length >= maxSessions;
    // 达到上限时仅限制追加，编辑末轮仍可重新发送
    const reachedRoundLimit = hasActiveSession && summary.lastRound >= maxRounds && !composer.isEditingLastRound;
    // 区分正在等待的请求和需要用户处理的遗留问题
    const hasUnresolvedQuestion = summary?.pending != null && requestController == null;

    // 按剩余名额和当前选择启用会话操作，忙碌时暂停切换会话和修改模型设置
    newSessionButton.disabled = isBusy || full || store == null;
    deleteSessionButton.disabled = isBusy || !hasActiveSession;
    sessionList.inert = isBusy;
    providerForm.panel.inert = isBusy;

    // 刷新会话数量、上限提示和当前会话的标题及轮次
    document.getElementById("agent-count").textContent = `${sessions.length} / ${maxSessions}`;
    document.getElementById("agent-limit").hidden = !full;
    document.getElementById("agent-round-count").textContent = !hasActiveSession ? "" : `${summary.lastRound} / ${maxRounds} 轮`;
    document.getElementById("agent-title").textContent = !hasActiveSession ? "请选择会话" : getSessionTitle(summary);

    // 将会话限制和当前请求的取消信号传给输入区
    const isInputReadOnly = damaged || reachedRoundLimit;
    composer.updateControls(
        hasActiveSession,
        isBusy,
        isInputReadOnly,
        hasUnresolvedQuestion,
        requestController?.signal
    );

    // 禁用忙碌期间的轮次操作，会话名额用尽时额外禁用分叉
    for (const button of chatContainer.querySelectorAll("button")) {
        button.disabled = isBusy || (button.dataset.action === "fork" && full);
    }
}

/**
 * 刷新列表并绑定会话切换操作
 * @param {string} [activeSessionId] 当前选中的会话 ID
 */
function renderSessionList(activeSessionId) {
    renderSessions(sessionList, sessions, activeSessionId, sessionId => runSessionOperation(() => selectSession(sessionId)));
}

/** 渲染当前会话并绑定示例提问、分叉及末轮操作 */
function renderSessionHistory() {
    const { summary, rounds, damaged } = activeSession;
    // 损坏会话没有可展示的轮次时仅保留只读提示，避免空会话的示例操作写入草稿
    if (damaged && rounds.length === 0) {
        chatContainer.replaceChildren();
        return;
    }

    // 仅为完整且没有待处理问题的会话提供末轮编辑与删除操作
    const canModifyLastRound = !damaged && summary.pending == null;
    renderHistory(chatContainer, rounds, canModifyLastRound, {
        onSelectExampleQuestion: question => {
            if (composer.text === "" || confirm("用示例问题替换当前草稿？")) {
                replaceDraft(question);
            }
        },
        onForkSession: roundNumber => runSessionOperation(() => createSession(roundNumber)),
        onEditLastRound: question => {
            if (composer.text === "" || composer.text === question || confirm("用最后一个问题替换当前草稿？")) {
                replaceDraft(question, true);
            }
        },
        onDeleteLastRound: () => runSessionOperation(deleteLastRound)
    });
}

/** 按损坏、待处理问题和轮次上限的优先级显示会话提示 */
function updateSessionNotice() {
    const { summary, damaged } = activeSession;
    if (damaged) {
        composer.showNotice("会话存在缺失或损坏的轮次，已设为只读。可从损坏前的回答分叉，或删除整个会话。");
    } else if (summary.pending != null) {
        composer.showNotice("上次请求未完成，请选择恢复或丢弃上次的问题。",
            createButton({ text: "恢复上次问题", className: "agent-action" }, () => runSessionOperation(() => resolvePendingQuestion(true))),
            createButton({ text: "丢弃上次问题", className: "agent-action" }, () => runSessionOperation(() => resolvePendingQuestion(false))));
    } else if (summary.lastRound >= maxRounds && !composer.isEditingLastRound) {
        composer.showNotice(`本会话已满 ${maxRounds} 轮。可编辑或删除最后一轮，也可以新建会话。`);
    } else {
        composer.showNotice();
    }
}

/**
 * 新建并选中会话
 * @param {number} [forkRoundNumber] 分叉时包含的最后一轮序号，零表示创建空会话
 */
async function createSession(forkRoundNumber = 0) {
    // 先按列表检查剩余名额，写入时再以数据库中的实际数量为准
    if (sessions.length >= maxSessions) {
        throw new Error("已达会话数量上限，请先删除一个会话。");
    }
    const id = await store.createSession(forkRoundNumber > 0 ? activeSession.summary : null, forkRoundNumber);
    await selectSession(id);
    if (forkRoundNumber > 0) {
        composer.showStatus(`已复制前 ${forkRoundNumber} 轮，对原会话的修改不会影响此分支。`);
    }
}

/** 释放会话锁并清除当前会话及编辑状态 */
function closeSession() {
    releaseSessionLock?.();
    releaseSessionLock = null;
    activeSession = null;
    composer.setInput("");
}

/**
 * 释放原会话并打开目标会话，目标不存在时选择最近更新的会话
 * @param {string|null} id 优先打开的会话 ID
 */
async function selectSession(id) {
    // 释放原会话的锁并清空显示内容
    // 打开目标会话失败时也不能继续操作原会话
    closeSession();
    composer.showStatus();
    composer.showNotice();
    chatContainer.replaceChildren();
    sessions = await store.listSessions();
    // 优先选择指定会话，找不到时改选最近更新的会话
    if (!sessions.some(item => item.id === id)) {
        id = sessions[0]?.id;
    }
    if (id == null) {
        sessionPanel.open = true;
        renderSessionList();
        chatContainer.append(createElement("p", { className: "subtext", text: "暂无会话，请新建会话。" }));
        return;
    }

    renderSessionList(id);
    // 在支持 Web Locks 的环境中先尝试独占会话
    // 被其他标签页占用时只显示重试入口，不加载会话内容
    if (canLockSession) {
        releaseSessionLock = await store.tryLockSession(id);
        if (releaseSessionLock == null) {
            sessionPanel.open = true;
            composer.showNotice("此会话已在其他标签页打开。关闭或切换该页面的会话后重试。",
                createButton({ text: "重新打开", className: "agent-action" }, () => runSessionOperation(() => selectSession(id))));
            return;
        }
    }

    try {
        activeSession = await store.loadSession(id);
        sessionStorage.setItem(activeKey, id);

        // 仅在独占会话后自动恢复未完成的问题
        // 未持有锁时，其他标签页可能仍在等待回答
        if (activeSession.summary.pending != null && !activeSession.damaged && releaseSessionLock != null) {
            // 仅在草稿为空时自动恢复，否则保留两份输入供用户选择
            const { draft } = activeSession.summary;
            if (draft == null || draft.text === "") {
                await restorePendingQuestionAsDraft();
            }
            composer.showStatus("上次请求中断，未保存回答。模型可能已计费，请确认后再发送。", true);
        }
    } catch (error) {
        // 打开会话失败时立即释放已取得的锁，交由外层显示原始错误
        closeSession();
        throw error;
    }

    // 恢复草稿原文，仅在轮次版本一致时恢复末轮编辑状态
    // 末轮变动后直接重发旧草稿可能覆盖另一条回答
    const { draft, revision } = activeSession.summary;
    const editing = draft?.editing === true && draft.revision === revision && !activeSession.damaged;
    composer.setInput(draft?.text ?? "", editing);
    sessionPanel.open = !compact.matches;
    renderSessionList(id);
    renderSessionHistory();
    updateSessionNotice();
}

/** 确认后删除当前会话并重新选择会话 */
async function deleteSession() {
    if (!confirm(`删除「${getSessionTitle(activeSession.summary)}」及其全部记录和草稿？此操作无法撤销。`)) {
        return;
    }
    await store.removeSession(activeSession.summary);
    await selectSession(null);
}

/** 确认后删除最后一轮并重新加载会话 */
async function deleteLastRound() {
    if (!confirm("删除最后一个问题、回答和相关工具记录？此操作无法撤销。")) {
        return;
    }
    // 删除整轮后重新读取摘要，按新的轮次版本判断草稿能否继续编辑
    await store.removeLastRound(activeSession.summary);
    await selectSession(activeSession.summary.id);
}

/** 合并连续输入，清空输入框时立即移除草稿 */
function scheduleDraftSave() {
    const text = composer.text;
    if (text === "") {
        saveDraft(text);
        return;
    }

    // 沿用本批首次输入的截止时间，持续打字时也能定期保存
    // 保留已确认的输入，定时器触发时输入框内可能已有新的候选文字
    const now = performance.now();
    const deadline = scheduledDraft?.deadline ?? now + maxDraftSaveDelay;
    const remaining = deadline - now;
    if (remaining <= 0) {
        saveDraft(text);
        return;
    }
    clearTimeout(scheduledDraft?.timer);
    const timer = window.setTimeout(() => saveDraft(text), Math.min(draftSaveDelay, remaining));
    scheduledDraft = { timer, deadline, text };
}

/**
 * 取消延迟保存并写入当前会话的草稿
 * @param {string} text 已确认的输入原文，空字符串表示清除草稿
 */
function saveDraft(text) {
    clearTimeout(scheduledDraft?.timer);
    scheduledDraft = null;
    const { summary } = activeSession;
    const draft = text === "" ? null : { text, editing: composer.isEditingLastRound, revision: summary.revision };

    // 保留最近一次事务的完成信号，不用异步返回的摘要替换页面上的当前会话
    draftWrite = store.updateSessionInput(summary, { draft }).catch(() => {
        composer.showStatus("草稿保存失败，请检查浏览器存储空间。", true);
    });
}

/**
 * 立即提交尚在等待的输入，避免切换会话或更新轮次后再写入旧草稿
 * @returns {Promise<unknown>} 最近一次草稿写入的完成信号
 */
function flushDraft() {
    if (scheduledDraft != null) {
        saveDraft(scheduledDraft.text);
    }
    return draftWrite;
}

/**
 * 替换并保存草稿，将光标移到文本末尾
 * @param {string} text 保留换行和空白的输入原文
 * @param {boolean} [isEditingLastRound] 是否编辑最后一轮
 */
function replaceDraft(text, isEditingLastRound = false) {
    composer.setInput(text, isEditingLastRound);
    saveDraft(composer.text);
    updateSessionNotice();
    updateControls();
    composer.focus();
}

/** 将待处理问题保存为草稿并清除请求记录 */
async function restorePendingQuestionAsDraft() {
    const { summary } = activeSession;
    // 恢复原始输入及其编辑状态
    const { text, editing, revision } = summary.pending;
    activeSession.summary = await store.updateSessionInput(summary, { draft: { text, editing, revision }, pending: null });
}

/**
 * 由用户确认如何处理未完成的问题
 * @param {boolean} restore 是否用旧问题覆盖当前草稿，否则仅丢弃旧问题
 */
async function resolvePendingQuestion(restore) {
    // 先说明对当前草稿的影响，再展示待处理的问题
    // 取消确认时保留两份输入，用户可通过原提示再次选择
    const confirmationText = restore ? "用以下问题替换当前草稿？" : "丢弃以下问题并保留当前草稿？";
    if (!confirm(`${confirmationText}\n\n${activeSession.summary.pending.text}`)) {
        return;
    }
    // 恢复时替换当前草稿，丢弃时仅清除待处理问题
    if (restore) {
        await restorePendingQuestionAsDraft();
    } else {
        await store.updateSessionInput(activeSession.summary, { pending: null });
    }
    await selectSession(activeSession.summary.id);
}

/**
 * 用预览替换空会话提示或原末轮，仅改变页面显示
 * @param {import("../components/agent-round.js").RoundPreview} round 待发送的轮次
 * @param {boolean} replaceLast 是否替换末轮预览
 * @returns {HTMLElement} 当前预览节点
 */
function startRoundPreview(round, replaceLast) {
    composer.setInput("");
    if (compact.matches) {
        providerForm.panel.open = false;
        sessionPanel.open = false;
    }
    composer.showNotice();
    updateControls();
    // 只移除空会话提示或被替换的末轮节点
    // 请求失败时仍可从已保存的轮次重建对话
    if (activeSession.rounds.length === 0 || replaceLast) {
        chatContainer.lastElementChild?.remove();
    }
    const preview = createRoundElement(round);
    chatContainer.append(preview);
    chatContainer.scrollTop = chatContainer.scrollHeight;
    composer.showStatus("正在发送");
    composer.focus(compact.matches);
    return preview;
}

/**
 * 替换预览，仅在用户接近底部时跟随最新进度
 * @param {HTMLElement} preview 旧预览节点
 * @param {import("../components/agent-round.js").RoundPreview} round 最新进度
 * @returns {HTMLElement} 新预览节点
 */
function updateRoundPreview(preview, round) {
    // 在替换节点前记录用户是否停留在底部附近，避免打断向上翻阅
    const follow = chatContainer.scrollHeight - chatContainer.scrollTop - chatContainer.clientHeight < 64;
    const next = createRoundElement(round);
    preview.replaceWith(next);
    if (follow) {
        chatContainer.scrollTop = chatContainer.scrollHeight;
    }
    return next;
}

/**
 * 恢复中断的问题，已有新草稿时保留两份输入供用户选择
 * @param {boolean} stopped 是否主动停止
 * @param {unknown} error 请求失败原因
 */
async function handleRequestInterruption(stopped, error) {
    try {
        // 输入框为空时先保存草稿，再将原问题和编辑状态回填到页面
        // 已有新输入时保留待处理问题，由用户决定是否覆盖草稿
        if (composer.text === "") {
            await restorePendingQuestionAsDraft();
            const { text, editing } = activeSession.summary.draft;
            composer.setInput(text, editing);
        }
    } finally {
        // 移除中断的回答预览，恢复草稿时发生冲突也要显示原有历史
        renderSessionHistory();
    }
    updateSessionNotice();
    composer.showStatus(stopped ? "已停止，本轮未保存。" : getErrorMessage(error, "本轮未保存，请检查网络连接和模型配置。"), true);
}

/**
 * 整轮提交后再替换内存记录，写入失败时保留可复制的完整回答
 * @param {import("../components/agent-round.js").CompletedRound} round 已接收的轮次
 * @param {HTMLElement} preview 当前预览节点
 * @param {boolean} replacedLastRound 是否编辑重发
 */
async function saveCompletedRound(round, preview, replacedLastRound) {
    let saved;
    try {
        saved = await store.saveRound(activeSession.summary, round);
    } catch (error) {
        // 用完整回答替换进度预览，保留复制和重新加载入口
        preview.replaceWith(createRoundElement(round));
        composer.showNotice("回答未能保存，请在离开前复制内容。",
            createButton({ text: "重新加载", className: "agent-action" }, () => runSessionOperation(() => selectSession(activeSession.summary.id))));
        composer.showStatus(getErrorMessage(error, "请检查浏览器存储权限和剩余空间。"), true);
        return;
    }

    // 仅在事务提交后更新对应轮次，并将会话移至列表首位
    // 存储序号从 1 开始，数组下标从 0 开始
    activeSession.summary = saved.summary;
    activeSession.rounds[saved.record.number - 1] = saved.record;
    sessions = [saved.summary, ...sessions.filter(item => item.id !== saved.summary.id)];
    renderSessionList(saved.summary.id);
    renderSessionHistory();
    updateSessionNotice();
    composer.showStatus(replacedLastRound ? "已替换最后一轮。" : "回答已保存。");
}

/** 结束请求并等待输入区的草稿保存完成 */
async function finishChatRequest() {
    // 退出请求状态并暂停输入，防止等待草稿写入时又产生新草稿
    requestController = null;
    updateControls();
    await flushDraft();
}

/** 提交当前问题，更新轮次预览并在收到完整回答后保存本轮记录 */
async function submitQuestion() {
    // 使用发送时的表单配置，后续请求会将会话历史发送给当前模型服务
    const provider = providerForm.prepare();
    if (provider == null) {
        composer.showStatus("请先填写接口地址、模型名称和 API Key。", true);
        return;
    }

    // 编辑重发时排除原末轮，历史超限时保留输入并停止发送
    const { rounds } = activeSession;
    const history = getHistory(composer.isEditingLastRound ? rounds.slice(0, -1) : rounds, historyLimits);
    // 记录发送时的轮次版本和独立请求标识，供保存回答时核对
    const pending = {
        id: newId(),
        text: composer.text,
        editing: composer.isEditingLastRound,
        revision: activeSession.summary.revision
    };
    // 先保存待处理问题，成功后再清空输入框并发起请求
    activeSession.summary = await store.updateSessionInput(activeSession.summary, { pending, draft: null });
    const roundPreview = { userText: pending.text, toolExecutions: [] };
    requestController = new AbortController();
    const requestSignal = requestController.signal;
    let previewElement = startRoundPreview(roundPreview, pending.editing);
    let completedRound;
    try {
        // 按事件更新进度文字和工具记录，保留每次替换后的预览节点
        completedRound = await requestRound(api, provider, history, roundPreview, requestSignal, (text, toolName) => {
            if (toolName != null) {
                composer.showStatus(formatToolProgress(toolName));
            } else if (text != null && text !== "") {
                composer.showStatus(text);
            }
            previewElement = updateRoundPreview(previewElement, roundPreview);
        });
        // 在请求返回后再次检查停止信号，避免提交已取消的回答
        requestSignal.throwIfAborted();
    } catch (error) {
        await finishChatRequest();
        await handleRequestInterruption(requestSignal.aborted, error);
        return;
    }

    await finishChatRequest();
    // 单独处理完整回答的保存结果，避免把写入失败当成请求中断
    await saveCompletedRound(completedRound, previewElement, pending.editing);
}

deleteSessionButton.addEventListener("click", () => runSessionOperation(deleteSession));
newSessionButton.addEventListener("click", () => runSessionOperation(() => createSession()));
// 页面转入后台时提前提交草稿，浏览器关闭时未必能等到事务完成
document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
        void flushDraft();
    }
});
// 导航离开当前文档时取消请求并释放锁，切换标签页或窗口失焦时继续持锁
window.addEventListener("pagehide", () => {
    void flushDraft();
    requestController?.abort();
    releaseSessionLock?.();
});
// 从往返缓存恢复时重新加载页面，重新申请锁并读取最新会话
window.addEventListener("pageshow", event => {
    if (event.persisted) {
        location.reload();
    }
});
// 回到标签页时刷新其他页面可能已修改的会话列表
window.addEventListener("focus", async () => {
    if (isBusy || store == null) {
        return;
    }
    try {
        const latest = await store.listSessions();
        // 读取期间若已开始会话操作，放弃本次刷新结果
        if (!isBusy) {
            sessions = latest;
            renderSessionList(activeSession?.summary.id);
            updateControls();
        }
    } catch {
        composer.showStatus("无法刷新会话列表，请重新加载页面。", true);
    }
});

void runSessionOperation(async () => {
    // 独立展示跨标签页风险提示，切换会话或恢复草稿时保留提示
    if (!canLockSession) {
        document.getElementById("agent-insecure").hidden = window.isSecureContext;
        document.getElementById("agent-lock-warning").hidden = false;
    }
    // 恢复模型设置，未填写密钥时展开面板
    providerForm.load();

    // 打开数据库后恢复当前标签页的选择，尚无会话时创建空会话
    store = await AgentStore.open(databaseName, maxRounds);
    sessions = await store.listSessions();
    if (sessions.length > 0) {
        await selectSession(sessionStorage.getItem(activeKey));
    } else {
        await createSession();
    }
});