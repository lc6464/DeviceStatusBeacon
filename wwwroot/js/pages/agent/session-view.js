/** @import { AgentComposer } from "./composer.js" */
/** @import { AgentSessionManager } from "./session-manager.js" */
/** @import { LoadedSession, SessionSummary } from "./session-store.js" */

import { createButton, createElement } from "../../components/dom.js";
import { createChatPlaceholder, renderHistory } from "./render.js";
import { isValidRoundNumber } from "./round.js";
import { getSessionTitle } from "./session-manager.js";
import { getRoundLimitMessage, getSessionLimitMessage, maxSessions } from "./session-store.js";

/** 管理会话列表、对话记录和会话操作提示 */
export class AgentSessionView {
    /** 会话列表 */
    #sessionList = document.getElementById("agent-session-list");
    /** 窄屏下可折叠的会话面板 */
    sessionPanel = this.#sessionList.closest("details");
    /** 新建空会话按钮 */
    #newSessionButton = /** @type {HTMLButtonElement} */ (document.getElementById("agent-new-session"));
    /** 删除当前会话按钮 */
    #deleteSessionButton = /** @type {HTMLButtonElement} */ (document.getElementById("agent-delete-session"));
    /** 历史轮次和当前请求预览共用的对话容器 */
    chatContainer = document.getElementById("agent-chat");
    /** 会话操作错误提示容器 */
    #sessionErrorContainer = document.getElementById("agent-session-error");
    /** 当前会话的轮次限制和只读提示容器 */
    #sessionNoticeContainer = document.getElementById("agent-session-notice");
    /** 消息输入区 */
    #composer;
    /** 单个会话的轮次上限 */
    #maxRounds;
    /** 交由页面协调的会话操作 */
    #callbacks;

    /**
     * 绑定会话操作，列表与历史重新渲染时复用相同的回调
     * @param {AgentComposer} composer 消息输入区
     * @param {number} maxRounds 单个会话的轮次上限
     * @param {object} callbacks 页面提供的会话操作
     * @param {() => void} callbacks.onCreateSession 新建空会话
     * @param {() => void} callbacks.onDeleteSession 删除当前会话
     * @param {(sessionId: string) => void} callbacks.onSelectSession 打开指定会话
     * @param {(roundNumber: number) => void} callbacks.onForkSession 从指定轮次分叉
     * @param {() => void} callbacks.onDeleteLastRound 删除末轮
     * @param {(draftText: string, isEditingLastRound: boolean) => void} callbacks.onReplaceDraft 替换输入内容和编辑状态
     * @param {(shouldRestore: boolean) => void} callbacks.onResolvePendingQuestion 恢复或丢弃未完成的问题
     */
    constructor(composer, maxRounds, callbacks) {
        this.#composer = composer;
        this.#maxRounds = maxRounds;
        this.#callbacks = callbacks;
        this.#newSessionButton.addEventListener("click", callbacks.onCreateSession);
        this.#deleteSessionButton.addEventListener("click", callbacks.onDeleteSession);
    }

    /**
     * 刷新会话列表并保持选中项可见
     * @param {SessionSummary[]} sessionSummaries 会话摘要
     * @param {string} [activeSessionId] 选中的会话 ID
     */
    renderSessionList(sessionSummaries, activeSessionId) {
        this.#sessionList.replaceChildren();
        for (const sessionSummary of sessionSummaries) {
            const title = getSessionTitle(sessionSummary);
            // 摘要中的末轮序号无效时不推测实际轮数
            const roundCountText = isValidRoundNumber(sessionSummary.lastRoundNumber, 0) ? `${sessionSummary.lastRoundNumber} 轮` : "轮次未知";
            this.#sessionList.append(createButton({
                className: "agent-session",
                attributes: { title, "aria-current": String(activeSessionId === sessionSummary.sessionId) },
                children: [
                    createElement("span", { text: title }),
                    createElement("small", { text: roundCountText })
                ]
            }, () => this.#callbacks.onSelectSession(sessionSummary.sessionId)));
        }
        // 重新生成列表后滚动到当前会话，避免选中项落在可视区域下方
        const activeSessionButton = /** @type {HTMLElement} */ (this.#sessionList.querySelector('[aria-current="true"]'));
        if (activeSessionButton != null) {
            this.#sessionList.scrollTop = Math.max(0, activeSessionButton.offsetTop - this.#sessionList.clientHeight + activeSessionButton.offsetHeight);
        }
    }

    /**
     * 提示目标会话已被其他标签页占用并提供重试入口
     * @param {string} sessionId 待重新打开的会话 ID
     */
    showSessionInUseNotice(sessionId) {
        this.sessionPanel.open = true;
        const sessionInUsePlaceholder = createChatPlaceholder("会话已在其他标签页打开", "请先在该标签页切换会话或关闭标签页，然后重试。");
        sessionInUsePlaceholder.append(createButton({ text: "重新打开" }, () => this.#callbacks.onSelectSession(sessionId)));
        this.chatContainer.replaceChildren(sessionInUsePlaceholder);
    }

    /**
     * 渲染当前会话并绑定示例提问、分叉及末轮操作
     * @param {LoadedSession} activeSession 已加载的会话
     */
    renderSessionHistory(activeSession) {
        renderHistory(this.chatContainer, activeSession, this.#maxRounds, {
            onResolvePendingQuestion: this.#callbacks.onResolvePendingQuestion,
            onSelectExampleQuestion: questionText => {
                if (this.#composer.text === "" || confirm("用示例问题替换当前草稿？")) {
                    this.#callbacks.onReplaceDraft(questionText, false);
                }
            },
            onForkSession: this.#callbacks.onForkSession,
            onEditLastRound: questionText => {
                if (this.#composer.text === "" || this.#composer.text === questionText || confirm("用最后一个问题替换当前草稿？")) {
                    this.#callbacks.onReplaceDraft(questionText, true);
                }
            },
            onDeleteLastRound: this.#callbacks.onDeleteLastRound
        });
    }

    /**
     * 显示或清除会话操作错误
     * @param {string} [errorMessage] 错误说明，省略时清除
     */
    showSessionError(errorMessage = "") {
        this.#sessionErrorContainer.hidden = errorMessage === "";
        this.#sessionErrorContainer.textContent = errorMessage;
    }

    /**
     * 根据会话容量、完整性和请求进度更新页面控件
     * @param {AgentSessionManager|null} sessionManager 当前页面的会话管理器
     * @param {boolean} isBusy 是否正在执行会话操作
     * @param {AbortSignal|undefined} requestSignal 当前请求的取消信号
     */
    updateSessionControls(sessionManager, isBusy, requestSignal) {
        // 读取当前会话状态，管理器不可用时按无选中会话和零个会话更新控件
        // IndexedDB 尚未打开或打开失败时，sessionManager 为 null
        // 初始化成功后，未打开会话时 sessionManager.activeSession 为 null
        const activeSession = sessionManager?.activeSession;
        const hasActiveSession = activeSession != null;

        const sessionCount = sessionManager?.sessionSummaries.length ?? 0;
        const sessionLimitMessage = getSessionLimitMessage(sessionCount);
        const hasReachedSessionLimit = sessionLimitMessage != null;

        // 按剩余名额和当前选择启用会话操作，忙碌时暂停切换会话
        this.#newSessionButton.disabled = isBusy || sessionManager == null || hasReachedSessionLimit;
        this.#deleteSessionButton.disabled = isBusy || !hasActiveSession;
        this.#sessionList.inert = isBusy;

        // 刷新会话数量、上限提示和当前会话的标题及轮次
        document.getElementById("agent-count").textContent = `${sessionCount} / ${maxSessions}`;
        const sessionLimitNotice = document.getElementById("agent-limit");
        sessionLimitNotice.hidden = !hasReachedSessionLimit;
        sessionLimitNotice.textContent = sessionLimitMessage;

        // 更新标题栏中的轮次统计，摘要不可靠时显示会话损坏状态
        const roundCountLabel = document.getElementById("agent-round-count");
        if (hasActiveSession) {
            roundCountLabel.textContent = activeSession.isDamaged ? "会话损坏" : `${activeSession.sessionSummary.lastRoundNumber} / ${this.#maxRounds} 轮`;
        } else {
            roundCountLabel.textContent = "";
        }
        document.getElementById("agent-title").textContent = hasActiveSession ? getSessionTitle(activeSession.sessionSummary) : "请选择会话";

        // 根据会话完整性、轮次上限和待处理问题设置输入与发送权限
        // 损坏或满额时仍允许复制输入，待处理问题仅阻止再次提交
        const roundLimitMessage = hasActiveSession && !activeSession.isDamaged
            ? getRoundLimitMessage(activeSession.sessionSummary.lastRoundNumber, this.#maxRounds, this.#composer.isEditingLastRound)
            : null;
        const isReadOnly = activeSession?.isDamaged === true || roundLimitMessage != null;
        const canSubmit = hasActiveSession && !isReadOnly && activeSession.sessionSummary.pending == null;
        this.#composer.updateControls(hasActiveSession, isBusy, isReadOnly, canSubmit, requestSignal);

        // 禁用忙碌期间的轮次操作，会话名额用尽时额外禁用分叉
        for (const button of this.chatContainer.querySelectorAll("button")) {
            button.disabled = isBusy || (button.dataset.action === "fork" && hasReachedSessionLimit);
        }

        // 操作结束后再提示当前会话的限制，避免切换期间保留旧会话的说明
        const sessionNoticeText = !isBusy && hasActiveSession
            ? this.#getSessionNoticeText(activeSession, hasReachedSessionLimit, roundLimitMessage)
            : "";
        this.#sessionNoticeContainer.hidden = sessionNoticeText === "";
        this.#sessionNoticeContainer.textContent = sessionNoticeText;
    }

    /** 展开会话列表并提示用户新建会话 */
    showEmptySessionNotice() {
        this.sessionPanel.open = true;
        this.chatContainer.append(createElement("p", { className: "subtext", text: "暂无会话，请新建会话。" }));
    }

    /**
     * 说明当前会话的只读原因、容量及可用操作
     * @param {LoadedSession} activeSession 已加载的会话
     * @param {boolean} hasReachedSessionLimit 是否已用完新建和分叉名额
     * @param {string|null} roundLimitMessage 当前操作的轮次限制提示
     * @returns {string} 当前会话的操作说明，无需提示时返回空字符串
     */
    #getSessionNoticeText(activeSession, hasReachedSessionLimit, roundLimitMessage) {
        const { sessionSummary, loadedRounds, lastForkableRoundNumber } = activeSession;
        if (activeSession.isDamaged) {
            // 没有可展示的记录和缺失区间时，对话区已单独说明损坏情况
            if (loadedRounds.length === 0 && !isValidRoundNumber(sessionSummary.lastRoundNumber)) {
                return "";
            }

            // 沿用分叉按钮的轮次范围，区分历史不完整和本地会话名额不足
            if (lastForkableRoundNumber === 0) {
                return "会话已损坏，仅供查看。当前会话没有可供分叉的历史，请在备份相关信息后删除整个会话。";
            }

            if (hasReachedSessionLimit) {
                return "会话已损坏，仅供查看。本地会话数量已达到或超过上限，当前无法分叉。";
            }

            const forkRange = lastForkableRoundNumber === 1 ? "第 1 轮的回答" : `前 ${lastForkableRoundNumber} 轮中的任一回答`;
            return `会话已损坏，仅供查看。可从${forkRange}分叉，或删除整个会话。`;
        }

        // 待处理问题需先在对话中解决，此时不提示编辑或删除末轮
        if (sessionSummary.pending != null || roundLimitMessage == null) {
            return "";
        }

        // 满额时可编辑末轮，超限时需要先删除末轮或从较早的回答分叉
        roundLimitMessage = roundLimitMessage.replace(/。$/, "");
        if (sessionSummary.lastRoundNumber === this.#maxRounds) {
            const availableActionsText = hasReachedSessionLimit ? "，可编辑或删除最后一轮。" : "，请新建会话，或编辑、删除最后一轮。";
            return roundLimitMessage + availableActionsText;
        } else {
            const availableActionsText = hasReachedSessionLimit ? "，可从最后一轮开始逐轮删除。" : `，可从前 ${lastForkableRoundNumber} 轮分叉，或从最后一轮开始逐轮删除。`;
            return roundLimitMessage + availableActionsText;
        }
    }
}