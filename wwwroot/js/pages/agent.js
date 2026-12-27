import { createButton } from "../components/dom.js";
import { getErrorMessage } from "../components/problem-details.js";
import { AgentStore } from "../components/agent-store.js";
import { getHistory } from "../components/agent-round.js";
import { requestRound } from "../components/agent-chat.js";
import {
    createRoundElement, getSessionTitle, formatToolProgress,
    insertRoundPreview, updateRoundPreview
} from "../components/agent-render.js";
import { AgentSettings } from "../components/agent-settings.js";
import { AgentComposer } from "./agent/composer.js";
import { AgentDraftWriter } from "./agent/drafts.js";
import { AgentSessionManager, activeSessionStorageKey, supportsSessionLocks } from "./agent/sessions.js";
import { AgentSessionView } from "./agent/session-view.js";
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
const composer = new AgentComposer({
    onInput: () => draftWriter.scheduleSave(sessionManager.activeSession.summary, composer.text, composer.isEditingLastRound),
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

const sessionView = new AgentSessionView(composer, maxRounds, {
    onCreateSession: () => runSessionOperation(createSession),
    onDeleteSession: () => runSessionOperation(deleteSession),
    onSelectSession: sessionId => runSessionOperation(() => selectSession(sessionId)),
    onForkSession: roundNumber => runSessionOperation(() => createSession(roundNumber)),
    onDeleteLastRound: () => runSessionOperation(deleteLastRound),
    onReplaceDraft: replaceDraft,
    onResolvePendingQuestion: shouldRestore => runSessionOperation(() => resolvePendingQuestion(shouldRestore))
});

const compactLayout = matchMedia("(max-width: 52em)");
/** 按页面路径区分的会话数据库名称 */
const databaseName = `deviceStatusBeacon.agent:${location.pathname.toLowerCase().replace(/\/$/, "")}`;
/** @type {AgentSessionManager|null} 数据库打开后可用的会话管理器 */
let sessionManager = null;
/** @type {AgentDraftWriter|null} 数据库打开后可用的草稿写入调度器 */
let draftWriter = null;
/** @type {AbortController|null} 仅在本轮请求期间有效 */
let requestController = null;
/** 是否正在执行会话操作，包括等待模型回答和保存结果 */
let isBusy = false;

/**
 * 执行会话操作并统一管理忙碌状态、草稿保存及错误提示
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
        await draftWriter?.flush();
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
    providerForm.panel.inert = isBusy;
    sessionView.updateSessionControls(sessionManager, isBusy, requestController?.signal);
}

/**
 * 新建并选中会话
 * @param {number} [forkRoundNumber] 分叉时包含的最后一轮序号，零表示创建空会话
 */
async function createSession(forkRoundNumber = 0) {
    const newSessionId = await sessionManager.createSession(forkRoundNumber);
    await selectSession(newSessionId);
    if (forkRoundNumber > 0) {
        composer.showStatus(`已复制前 ${forkRoundNumber} 轮，此分支与原会话的修改互不影响。`);
    }
}

/**
 * 切换当前会话并恢复对话记录、草稿和编辑状态
 * @param {string|null} sessionId 优先打开的会话 ID
 */
async function selectSession(sessionId) {
    // 先清空原会话的输入和显示内容，打开失败时不能继续操作原会话
    composer.setInput("");
    composer.showStatus();
    composer.showNotice();
    sessionView.chatContainer.replaceChildren();
    const selectedSessionId = await sessionManager.prepareSessionSelection(sessionId);
    if (selectedSessionId == null) {
        sessionView.renderSessionList(sessionManager.sessionSummaries);
        sessionView.showEmptySessionNotice();
        return;
    }

    // 先显示选中项，被其他标签页占用时仅提供重试入口
    sessionView.renderSessionList(sessionManager.sessionSummaries, selectedSessionId);
    const sessionOpenResult = await sessionManager.openSession(selectedSessionId);
    if (sessionOpenResult === "locked") {
        sessionView.showSessionInUseNotice(selectedSessionId);
        return;
    }
    if (sessionOpenResult === "interrupted") {
        composer.showStatus("上次请求中断，未保存回答。模型可能已计费，请确认后再发送。", true);
    }

    // 恢复草稿原文，仅在轮次版本一致时恢复末轮编辑状态
    // 末轮变动后直接重发旧草稿可能覆盖另一条回答
    const { activeSession } = sessionManager;
    const { draft, revision } = activeSession.summary;
    const isEditingLastRound = draft?.editing === true && draft.revision === revision && !activeSession.damaged;
    composer.setInput(draft?.text ?? "", isEditingLastRound);
    sessionView.sessionPanel.open = !compactLayout.matches;
    sessionView.renderSessionHistory(activeSession);
    sessionView.updateSessionNotice(activeSession);
}

/** 确认后删除当前会话并重新选择会话 */
async function deleteSession() {
    if (!confirm(`删除「${getSessionTitle(sessionManager.activeSession.summary)}」及其全部记录和草稿？此操作无法撤销。`)) {
        return;
    }
    await sessionManager.deleteActiveSession();
    await selectSession(null);
}

/** 确认后删除最后一轮并重新加载会话 */
async function deleteLastRound() {
    if (!confirm("删除最后一个问题、回答和相关工具记录？此操作无法撤销。")) {
        return;
    }
    // 删除整轮后重新读取摘要，按新的轮次版本判断草稿能否继续编辑
    const sessionId = await sessionManager.deleteLastRound();
    await selectSession(sessionId);
}

/**
 * 替换并保存草稿，将光标移到文本末尾
 * @param {string} text 保留换行和空白的输入原文
 * @param {boolean} [isEditingLastRound] 是否编辑最后一轮
 */
function replaceDraft(text, isEditingLastRound = false) {
    composer.setInput(text, isEditingLastRound);
    draftWriter.saveNow(sessionManager.activeSession.summary, composer.text, isEditingLastRound);
    sessionView.updateSessionNotice(sessionManager.activeSession);
    updateControls();
    composer.focus();
}

/**
 * 按用户选择恢复或丢弃未完成的问题并重新加载会话
 * @param {boolean} shouldRestore 是否用旧问题覆盖当前草稿，否则仅丢弃旧问题
 */
async function resolvePendingQuestion(shouldRestore) {
    // 先说明对当前草稿的影响，再展示待处理的问题
    // 取消确认时保留两份输入，用户可通过原提示再次选择
    const confirmationText = shouldRestore ? "用以下问题替换当前草稿？" : "丢弃以下问题并保留当前草稿？";
    if (!confirm(`${confirmationText}\n\n${sessionManager.activeSession.summary.pending.text}`)) {
        return;
    }
    // 恢复时替换当前草稿，丢弃时仅清除待处理问题
    if (shouldRestore) {
        await sessionManager.restorePendingQuestionAsDraft();
    } else {
        await sessionManager.discardPendingQuestion();
    }
    await selectSession(sessionManager.activeSession.summary.id);
}

/**
 * 显示本轮提问和回答预览并重新聚焦输入框
 * @param {import("../components/agent-round.js").RoundPreview} round 待发送的轮次
 * @param {boolean} isEditingLastRound 是否替换末轮预览
 * @returns {HTMLElement} 当前预览节点
 */
function startRoundPreview(round, isEditingLastRound) {
    composer.setInput("");
    if (compactLayout.matches) {
        providerForm.panel.open = false;
        sessionView.sessionPanel.open = false;
    }
    composer.showNotice();
    updateControls();
    const replaceLastElement = sessionManager.activeSession.rounds.length === 0 || isEditingLastRound;
    const preview = insertRoundPreview(sessionView.chatContainer, round, replaceLastElement);
    composer.showStatus("正在发送");
    composer.focus(compactLayout.matches);
    return preview;
}

/**
 * 处理请求中断后的历史显示和问题恢复
 * @param {boolean} wasStopped 是否主动停止
 * @param {unknown} error 请求失败原因
 */
async function handleRequestInterruption(wasStopped, error) {
    try {
        // 输入框为空时先保存草稿，再将原问题和编辑状态回填到页面
        // 已有新输入时保留待处理问题，由用户决定是否覆盖草稿
        if (composer.text === "") {
            await sessionManager.restorePendingQuestionAsDraft();
            const { text, editing: isEditingLastRound } = sessionManager.activeSession.summary.draft;
            composer.setInput(text, isEditingLastRound);
        }
    } finally {
        // 移除中断的回答预览，恢复草稿时发生冲突也要显示原有历史
        sessionView.renderSessionHistory(sessionManager.activeSession);
    }
    sessionView.updateSessionNotice(sessionManager.activeSession);
    composer.showStatus(wasStopped ? "已停止，本轮未保存。" : getErrorMessage(error, "本轮未保存，请检查网络连接和模型配置。"), true);
}

/**
 * 保存本轮问答并在页面上展示保存结果
 * @param {import("../components/agent-round.js").CompletedRound} round 已接收的轮次
 * @param {HTMLElement} preview 当前预览节点
 * @param {boolean} replacedLastRound 是否编辑重发
 */
async function saveCompletedRound(round, preview, replacedLastRound) {
    try {
        await sessionManager.saveCompletedRound(round);
    } catch (error) {
        // 用完整回答替换进度预览，保留复制和重新加载入口
        preview.replaceWith(createRoundElement(round));
        composer.showNotice("回答未能保存，请在离开前复制内容。",
            createButton({ text: "重新加载", className: "agent-action" }, () => runSessionOperation(() => selectSession(sessionManager.activeSession.summary.id))));
        composer.showStatus(getErrorMessage(error, "请检查浏览器存储权限和剩余空间。"), true);
        return;
    }

    sessionView.renderSessionList(sessionManager.sessionSummaries, sessionManager.activeSession.summary.id);
    sessionView.renderSessionHistory(sessionManager.activeSession);
    sessionView.updateSessionNotice(sessionManager.activeSession);
    composer.showStatus(replacedLastRound ? "已替换最后一轮。" : "回答已保存。");
}

/** 结束请求并等待输入区的草稿保存完成 */
async function finishChatRequest() {
    // 退出请求状态并暂停输入，防止等待草稿写入时又产生新草稿
    requestController = null;
    updateControls();
    await draftWriter?.flush();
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
    const { rounds } = sessionManager.activeSession;
    const history = getHistory(composer.isEditingLastRound ? rounds.slice(0, -1) : rounds, historyLimits);
    // 先保存待处理问题，成功后再清空输入框并发起请求
    const pendingQuestion = await sessionManager.savePendingQuestion(composer.text, composer.isEditingLastRound);
    const roundPreview = { userText: pendingQuestion.text, toolExecutions: [] };
    requestController = new AbortController();
    const requestSignal = requestController.signal;
    let previewElement = startRoundPreview(roundPreview, pendingQuestion.editing);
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
    await saveCompletedRound(completedRound, previewElement, pendingQuestion.editing);
}

// 页面转入后台时提前提交草稿，浏览器关闭时未必能等到事务完成
document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
        void draftWriter?.flush();
    }
});
// 导航离开当前文档时取消请求并释放锁，切换标签页或窗口失焦时继续持锁
window.addEventListener("pagehide", () => {
    void draftWriter?.flush();
    requestController?.abort();
    sessionManager?.releaseSessionLock();
});
// 从往返缓存恢复时重新加载页面，重新申请锁并读取最新会话
window.addEventListener("pageshow", event => {
    if (event.persisted) {
        location.reload();
    }
});

void runSessionOperation(async () => {
    // 独立展示跨标签页风险提示，切换会话或恢复草稿时保留提示
    if (!supportsSessionLocks) {
        document.getElementById("agent-insecure").hidden = window.isSecureContext;
        document.getElementById("agent-lock-warning").hidden = false;
    }
    // 恢复模型设置，未填写密钥时展开面板
    providerForm.load();

    // 为会话与草稿绑定同一个数据库连接
    const store = await AgentStore.open(databaseName, maxRounds);
    sessionManager = new AgentSessionManager(store);
    draftWriter = new AgentDraftWriter(store, () => composer.showStatus("草稿保存失败，请检查浏览器存储空间。", true));

    // 回到标签页时刷新其他页面可能已修改的会话列表
    window.addEventListener("focus", async () => {
        if (isBusy) {
            return;
        }
        try {
            const latestSummaries = await store.listSessions();
            // 读取期间若已开始会话操作，放弃本次刷新结果
            if (!isBusy) {
                sessionManager.sessionSummaries = latestSummaries;
                sessionView.renderSessionList(sessionManager.sessionSummaries, sessionManager.activeSession?.summary.id);
                updateControls();
            }
        } catch {
            composer.showStatus("无法刷新会话列表，请重新加载页面。", true);
        }
    });

    // 复用选择会话时读取的列表，仅在初始化时自动创建首个会话
    await selectSession(sessionStorage.getItem(activeSessionStorageKey));
    if (sessionManager.sessionSummaries.length === 0) {
        await createSession();
    }
});