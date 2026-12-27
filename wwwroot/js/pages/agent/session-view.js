import { createButton, createElement } from "../../components/dom.js";
import { getRoundLimitMessage, getSessionLimitMessage, isValidRoundNumber, maxSessions } from "./store.js";
import { createChatPlaceholder, getSessionTitle, renderHistory, renderSessions } from "./render.js";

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
    /** 消息输入区 */
    #composer;
    /** 单个会话的轮次上限 */
    #maxRounds;
    /** 交由页面协调的会话操作 */
    #callbacks;

    /**
     * 绑定会话操作，列表与历史重新渲染时复用相同的回调
     * @param {import("./composer.js").AgentComposer} composer 消息输入区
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
     * @param {import("./store.js").SessionSummary[]} sessionSummaries 会话摘要
     * @param {string} [activeSessionId] 选中的会话 ID
     */
    renderSessionList(sessionSummaries, activeSessionId) {
        renderSessions(this.#sessionList, sessionSummaries, activeSessionId, this.#callbacks.onSelectSession);
    }

    /**
     * 提示目标会话已被其他标签页占用并提供重试入口
     * @param {string} sessionId 待重新打开的会话 ID
     */
    showSessionInUseNotice(sessionId) {
        this.sessionPanel.open = true;
        const notice = createChatPlaceholder("会话已在其他标签页打开", "请先在该标签页切换会话或关闭标签页，然后重试。");
        notice.append(createButton({ text: "重新打开" }, () => this.#callbacks.onSelectSession(sessionId)));
        this.chatContainer.replaceChildren(notice);
    }

    /**
     * 渲染当前会话并绑定示例提问、分叉及末轮操作
     * @param {import("./store.js").LoadedSession} activeSession 已加载的会话
     */
    renderSessionHistory(activeSession) {
        renderHistory(this.chatContainer, activeSession, this.#maxRounds, {
            onResolvePendingQuestion: this.#callbacks.onResolvePendingQuestion,
            onSelectExampleQuestion: question => {
                if (this.#composer.text === "" || confirm("用示例问题替换当前草稿？")) {
                    this.#callbacks.onReplaceDraft(question, false);
                }
            },
            onForkSession: this.#callbacks.onForkSession,
            onEditLastRound: question => {
                if (this.#composer.text === "" || this.#composer.text === question || confirm("用最后一个问题替换当前草稿？")) {
                    this.#callbacks.onReplaceDraft(question, true);
                }
            },
            onDeleteLastRound: this.#callbacks.onDeleteLastRound
        });
    }

    /**
     * 根据会话容量、完整性和请求进度更新页面控件
     * @param {import("./sessions.js").AgentSessionManager|null} sessionManager 当前页面的会话管理器
     * @param {boolean} isBusy 是否正在执行会话操作
     * @param {AbortSignal|undefined} requestSignal 当前请求的取消信号
     */
    updateSessionControls(sessionManager, isBusy, requestSignal) {
        // 读取当前会话状态，管理器不可用时按无选中会话和零个会话更新控件
        // IndexedDB 尚未打开或打开失败时，sessionManager 为 null
        // 初始化成功后，未打开会话时仅 sessionManager.activeSession 为 null
        const activeSession = sessionManager?.activeSession;
        const hasActiveSession = activeSession != null;
        const summary = activeSession?.summary;
        const isDamaged = activeSession?.damaged ?? false;

        const sessionCount = sessionManager?.sessionSummaries.length ?? 0;
        const sessionLimitMessage = getSessionLimitMessage(sessionCount);
        const hasReachedSessionLimit = sessionLimitMessage != null;

        // 用完整会话的轮数判断能否写入，损坏会话单独说明只读原因
        const roundLimitMessage = hasActiveSession && !isDamaged
            ? getRoundLimitMessage(summary.lastRound, this.#maxRounds, this.#composer.isEditingLastRound)
            : null;

        // 区分正在等待的请求和需要用户处理的遗留问题
        const hasUnresolvedQuestion = summary?.pending != null && requestSignal == null;

        // 按剩余名额和当前选择启用会话操作，忙碌时暂停切换会话
        this.#newSessionButton.disabled = isBusy || hasReachedSessionLimit || sessionManager == null;
        this.#deleteSessionButton.disabled = isBusy || !hasActiveSession;
        this.#sessionList.inert = isBusy;

        // 刷新会话数量、上限提示和当前会话的标题及轮次
        document.getElementById("agent-count").textContent = `${sessionCount} / ${maxSessions}`;
        const sessionLimitNotice = document.getElementById("agent-limit");
        sessionLimitNotice.hidden = !hasReachedSessionLimit;
        sessionLimitNotice.textContent = sessionLimitMessage;

        // 损坏会话的末轮序号可能无效，改为显示只读状态
        const roundCount = document.getElementById("agent-round-count");
        if (hasActiveSession) {
            roundCount.textContent = isDamaged ? "会话损坏" : `${summary.lastRound} / ${this.#maxRounds} 轮`;
        } else {
            roundCount.textContent = "";
        }
        document.getElementById("agent-title").textContent = !hasActiveSession ? "请选择会话" : getSessionTitle(summary);

        // 将会话限制和当前请求的取消信号传给输入区
        const isInputReadOnly = isDamaged || roundLimitMessage != null;
        this.#composer.updateControls(
            hasActiveSession,
            isBusy,
            isInputReadOnly,
            hasUnresolvedQuestion,
            requestSignal
        );

        // 会话列表可能在标签页重新获得焦点后变化，提示和按钮使用相同的名额判断
        // 等待回答或处理遗留问题时保留请求提示，尤其是保存失败后的重新加载入口
        if (!isBusy && hasActiveSession && (isDamaged || summary.pending == null)) {
            this.#updateSessionNotice(activeSession, hasReachedSessionLimit, roundLimitMessage);
        }

        // 禁用忙碌期间的轮次操作，会话名额用尽时额外禁用分叉
        for (const button of this.chatContainer.querySelectorAll("button")) {
            button.disabled = isBusy || (button.dataset.action === "fork" && hasReachedSessionLimit);
        }
    }

    /** 展开会话列表并提示用户新建会话 */
    showEmptySessionNotice() {
        this.sessionPanel.open = true;
        this.chatContainer.append(createElement("p", { className: "subtext", text: "暂无会话，请新建会话。" }));
    }

    /**
     * 说明当前会话的只读原因、容量及可用操作
     * @param {import("./store.js").LoadedSession} activeSession 已加载的会话
     * @param {boolean} hasReachedSessionLimit 是否已用完新建和分叉名额
     * @param {string|null} roundLimitMessage 当前操作的轮次限制提示
     */
    #updateSessionNotice(activeSession, hasReachedSessionLimit, roundLimitMessage) {
        const { summary, rounds, lastForkableRound } = activeSession;
        if (activeSession.damaged) {
            // 没有可展示的记录和缺失区间时，对话区已单独说明损坏情况
            if (rounds.length === 0 && !isValidRoundNumber(summary.lastRound)) {
                this.#composer.showNotice();
                return;
            }

            // 沿用分叉按钮的轮次范围，区分历史不完整和本地会话名额不足
            if (lastForkableRound === 0) {
                this.#composer.showNotice("会话已损坏，仅供查看。当前会话没有可供分叉的历史，请在备份相关信息后删除整个会话。");
            } else if (hasReachedSessionLimit) {
                this.#composer.showNotice("会话已损坏，仅供查看。本地会话数量已达到或超过上限，当前无法分叉。");
            } else {
                const forkRange = lastForkableRound === 1 ? "第 1 轮的回答" : `前 ${lastForkableRound} 轮中的任一回答`;
                this.#composer.showNotice(`会话已损坏，仅供查看。可从${forkRange}分叉，或删除整个会话。`);
            }
            return;
        }

        if (roundLimitMessage == null) {
            this.#composer.showNotice();
            return;
        }

        // 满额时可编辑末轮，超限时需要先删除末轮或从较早的回答分叉
        roundLimitMessage = roundLimitMessage.replace(/。$/, "");
        if (summary.lastRound === this.#maxRounds) {
            const actions = hasReachedSessionLimit ? "，可编辑或删除最后一轮。" : "，请新建会话，或编辑、删除最后一轮。";
            this.#composer.showNotice(roundLimitMessage + actions);
        } else {
            const actions = hasReachedSessionLimit ? "，可从最后一轮开始逐轮删除。" : `，可从前 ${lastForkableRound} 轮分叉，或从最后一轮开始逐轮删除。`;
            this.#composer.showNotice(roundLimitMessage + actions);
        }
    }
}