/** @import { AgentProviderOptions } from "./agent/chat.js" */

import { getErrorMessage } from "../components/problem-details.js";
import { requestRound, SavedProviderMissingError } from "./agent/chat.js";
import { AgentComposer } from "./agent/composer.js";
import { AgentDraftWriter } from "./agent/drafts.js";
import { api, historyLimits, maxRounds, savedProvider, storageKeys } from "./agent/options.js";
import { AgentRoundPreview } from "./agent/preview.js";
import { AgentProviderForm } from "./agent/provider-form.js";
import { getHistory } from "./agent/round.js";
import { AgentSessionManager, getSessionTitle, supportsSessionLocks } from "./agent/session-manager.js";
import { AgentSessionStore } from "./agent/session-store.js";
import { AgentSessionView } from "./agent/session-view.js";

// 绑定模型设置、会话列表和消息输入区的控件
const providerForm = new AgentProviderForm(isBusy => composer.setProviderBusy(isBusy));
const composer = new AgentComposer({
    onInput: () => draftWriter.scheduleSave(sessionManager.activeSession.sessionSummary, composer.text, composer.isEditingLastRound),
    onCancelEdit: () => replaceDraft(""),
    onSubmit: async () => {
        // 在将输入框设为只读之前先校验并取得本轮配置
        const providerOptions = providerForm.prepareProviderOptions();
        if (providerOptions == null) {
            return;
        }

        // 提交期间将模型设置面板置为只读
        providerForm.setReadOnly(true);
        try {
            await runSessionOperation(() => submitQuestion(providerOptions));
        } finally {
            providerForm.setReadOnly(false);
        }
        // 保留用户在模型设置面板内的焦点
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
/** @type {AgentSessionManager|null} 数据库打开后可用的会话管理器 */
let sessionManager = null;
/** @type {AgentDraftWriter|null} 数据库打开后可用的草稿写入调度器 */
let draftWriter = null;
/** @type {AbortController|null} 当前对话请求的取消控制器 */
let requestController = null;
/** 是否正在执行会话操作 */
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
        sessionView.showSessionError();
        await operation();
    } catch (error) {
        sessionView.showSessionError(getErrorMessage(error, "无法读写本地会话，请检查浏览器存储权限和剩余空间。"));
    } finally {
        isBusy = false;
        updateControls();
    }
}

/** 根据会话容量、完整性和请求进度更新页面控件 */
function updateControls() {
    sessionView.updateSessionControls(sessionManager, isBusy, requestController?.signal);
}

/**
 * 新建并选中会话
 * @param {number} [forkRoundNumber] 分叉时包含的最后一轮序号，零表示创建空会话
 */
async function createSession(forkRoundNumber = 0) {
    const newSessionId = await sessionManager.createSession(forkRoundNumber);
    await selectSession(newSessionId);
}

/**
 * 切换当前会话并恢复对话记录、草稿和编辑状态
 * @param {string|null} sessionId 优先打开的会话 ID
 */
async function selectSession(sessionId) {
    // 先清空原会话的输入和显示内容，打开失败时不能继续操作原会话
    composer.setInput("");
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
    sessionStorage.setItem(storageKeys.activeSessionId, selectedSessionId);
    if (sessionOpenResult === "interrupted") {
        sessionView.showSessionError("上次请求中断，回答未保存，模型服务可能已计费。");
    }

    // 在当前末轮允许编辑时恢复编辑状态，损坏或超限时保留草稿原文
    const { activeSession } = sessionManager;
    const { draft, lastRoundNumber } = activeSession.sessionSummary;
    const isEditingLastRound = draft?.isEditingLastRound === true && !activeSession.isDamaged && lastRoundNumber <= maxRounds;
    composer.setInput(draft?.text ?? "", isEditingLastRound);
    sessionView.sessionPanel.open = !compactLayout.matches;
    sessionView.renderSessionHistory(activeSession);
}

/** 确认后删除当前会话并重新选择会话 */
async function deleteSession() {
    if (!confirm(`删除「${getSessionTitle(sessionManager.activeSession.sessionSummary)}」及其全部记录和草稿？此操作无法撤销。`)) {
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
    // 删除整轮后重新读取摘要，恢复已退出编辑状态的草稿
    const sessionId = await sessionManager.deleteLastRound();
    await selectSession(sessionId);
}

/**
 * 替换并保存草稿，将光标移到文本末尾
 * @param {string} draftText 保留换行和空白的输入原文
 * @param {boolean} [isEditingLastRound] 是否编辑最后一轮
 */
function replaceDraft(draftText, isEditingLastRound = false) {
    composer.setInput(draftText, isEditingLastRound);
    draftWriter.saveNow(sessionManager.activeSession.sessionSummary, composer.text, isEditingLastRound);
    updateControls();
    composer.focus();
}

/**
 * 按用户选择恢复或丢弃未完成的问题并重新加载会话
 * @param {boolean} shouldRestore 是否用旧问题覆盖当前草稿，否则仅丢弃旧问题
 */
async function resolvePendingQuestion(shouldRestore) {
    // 确认操作对草稿的影响，取消时保留两份输入和原有操作入口
    if (!confirm(shouldRestore ? "用上次的问题替换当前草稿？" : "丢弃上次的问题并保留当前草稿？")) {
        return;
    }
    // 恢复时替换当前草稿，丢弃时仅清除待处理问题
    if (shouldRestore) {
        await sessionManager.restorePendingQuestionAsDraft();
    } else {
        await sessionManager.discardPendingQuestion();
    }
    await selectSession(sessionManager.activeSession.sessionSummary.sessionId);
}

/**
 * 处理请求中断后的历史显示和问题恢复
 * @param {boolean} wasStopped 是否主动停止
 * @param {unknown} error 请求失败原因
 */
async function handleRequestInterruption(wasStopped, error) {
    if (!wasStopped) {
        sessionView.showSessionError(getErrorMessage(error, "本轮未保存，请检查网络连接和模型配置。"));
    }
    try {
        // 输入框为空时先保存草稿，再将原问题和编辑状态回填到页面
        // 已有新输入时保留待处理问题，由用户决定是否覆盖草稿
        if (composer.text === "") {
            await sessionManager.restorePendingQuestionAsDraft();
            const { text, isEditingLastRound } = sessionManager.activeSession.sessionSummary.draft;
            composer.setInput(text, isEditingLastRound);
        }
    } finally {
        // 移除中断的回答预览，恢复草稿失败也要显示原有历史
        sessionView.renderSessionHistory(sessionManager.activeSession);
    }
}

/**
 * 提交当前问题，在完整回答写入历史前保留预览
 * @param {AgentProviderOptions} providerOptions 本轮对话的模型配置
 * @returns {Promise<void>} 本轮请求及结果处理结束后完成
 */
async function submitQuestion(providerOptions) {
    // 编辑重发时排除原末轮，历史超限或问题写入失败时保留原输入
    const { loadedRounds } = sessionManager.activeSession;
    const history = getHistory(composer.isEditingLastRound ? loadedRounds.slice(0, -1) : loadedRounds, historyLimits);
    const pendingQuestion = await sessionManager.savePendingQuestion(composer.text, composer.isEditingLastRound);
    const roundPreview = new AgentRoundPreview(sessionView.chatContainer, pendingQuestion);
    composer.setInput("");
    if (compactLayout.matches) {
        providerForm.panel.open = false;
        sessionView.sessionPanel.open = false;
    }

    // 等待模型时允许继续输入，响应结束后先停止接收输入再提交新草稿
    requestController = new AbortController();
    const { signal } = requestController;
    updateControls();
    composer.focus(compactLayout.matches);
    let completedRound;
    try {
        completedRound = await requestRound(api, providerOptions, history, pendingQuestion.text, signal, roundPreview);
        signal.throwIfAborted();
    } catch (error) {
        await finishChatRequest();
        // 账号中已无保存的配置时切回手动填写，原问题沿用中断恢复流程
        if (error instanceof SavedProviderMissingError) {
            providerForm.switchToManualInput();
        }
        await handleRequestInterruption(signal.aborted, error);
        return;
    }

    // 完整回答先展示再保存，草稿写入失败不影响本轮提交
    roundPreview.showCompletedAnswer(completedRound);
    await finishChatRequest();
    try {
        await sessionManager.saveCompletedRound(completedRound);
    } catch (error) {
        const errorMessage = getErrorMessage(error, "请检查浏览器存储权限和剩余空间。");
        roundPreview.showSaveError(errorMessage, () => runSessionOperation(() => selectSession(sessionManager.activeSession.sessionSummary.sessionId)));
        return;
    }
    sessionView.renderSessionList(sessionManager.sessionSummaries, sessionManager.activeSession.sessionSummary.sessionId);
    sessionView.renderSessionHistory(sessionManager.activeSession);
}

/** 退出请求状态并等待输入区的草稿保存完成 */
async function finishChatRequest() {
    requestController = null;
    updateControls();
    await draftWriter.flush();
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
    providerForm.initialize(savedProvider);

    // 为会话与草稿绑定同一个数据库连接
    const sessionStore = await AgentSessionStore.open(storageKeys.sessions, maxRounds);
    sessionManager = new AgentSessionManager(sessionStore);
    draftWriter = new AgentDraftWriter(sessionStore);

    // 回到标签页时刷新其他页面可能已修改的会话列表
    window.addEventListener("focus", async () => {
        if (isBusy) {
            return;
        }
        try {
            const latestSummaries = await sessionStore.listSessions();
            // 读取期间若已开始会话操作，放弃本次刷新结果
            if (!isBusy) {
                sessionManager.sessionSummaries = latestSummaries;
                sessionView.renderSessionList(sessionManager.sessionSummaries, sessionManager.activeSession?.sessionSummary.sessionId);
                updateControls();
            }
        } catch {
            sessionView.showSessionError("无法刷新会话列表，请重新加载页面。");
        }
    });

    // 复用选择会话时读取的列表，仅在初始化时自动创建首个会话
    await selectSession(sessionStorage.getItem(storageKeys.activeSessionId));
    if (sessionManager.sessionSummaries.length === 0) {
        await createSession();
    }
});