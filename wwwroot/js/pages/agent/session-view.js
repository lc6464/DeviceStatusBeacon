import { createButton, createElement } from "../../components/dom.js";
import { maxSessions } from "../../components/agent-store.js";
import { getSessionTitle, renderHistory, renderSessions } from "../../components/agent-render.js";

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
     * @param {import("../../components/agent-store.js").SessionSummary[]} sessionSummaries 会话摘要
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
        this.#composer.showNotice("此会话已在其他标签页打开，请在关闭或切换该页面的会话后重试。",
            createButton({ text: "重新打开", className: "agent-action" }, () => this.#callbacks.onSelectSession(sessionId)));
    }

    /**
     * 渲染当前会话并绑定示例提问、分叉及末轮操作
     * @param {import("../../components/agent-store.js").LoadedSession} activeSession 已加载的会话
     */
    renderSessionHistory(activeSession) {
        const { summary, rounds, damaged: isDamaged } = activeSession;
        // 损坏会话没有可展示的轮次时仅保留只读提示，避免空会话的示例操作写入草稿
        if (isDamaged && rounds.length === 0) {
            this.chatContainer.replaceChildren();
            return;
        }

        // 仅为完整且没有待处理问题的会话提供末轮编辑与删除操作
        const canModifyLastRound = !isDamaged && summary.pending == null;
        renderHistory(this.chatContainer, rounds, canModifyLastRound, {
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
        const summary = sessionManager?.activeSession?.summary ?? null;
        const hasActiveSession = summary != null;
        const isDamaged = sessionManager?.activeSession?.damaged ?? false;
        const sessionCount = sessionManager?.sessionSummaries.length ?? 0;
        const hasReachedSessionLimit = sessionCount >= maxSessions;
        // 达到上限时仅限制追加，编辑末轮仍可重新发送
        const hasReachedRoundLimit = hasActiveSession && summary.lastRound >= this.#maxRounds && !this.#composer.isEditingLastRound;
        // 区分正在等待的请求和需要用户处理的遗留问题
        const hasUnresolvedQuestion = summary?.pending != null && requestSignal == null;

        // 按剩余名额和当前选择启用会话操作，忙碌时暂停切换会话
        this.#newSessionButton.disabled = isBusy || hasReachedSessionLimit || sessionManager == null;
        this.#deleteSessionButton.disabled = isBusy || !hasActiveSession;
        this.#sessionList.inert = isBusy;

        // 刷新会话数量、上限提示和当前会话的标题及轮次
        document.getElementById("agent-count").textContent = `${sessionCount} / ${maxSessions}`;
        document.getElementById("agent-limit").hidden = !hasReachedSessionLimit;
        document.getElementById("agent-round-count").textContent = !hasActiveSession ? "" : `${summary.lastRound} / ${this.#maxRounds} 轮`;
        document.getElementById("agent-title").textContent = !hasActiveSession ? "请选择会话" : getSessionTitle(summary);

        // 将会话限制和当前请求的取消信号传给输入区
        const isInputReadOnly = isDamaged || hasReachedRoundLimit;
        this.#composer.updateControls(
            hasActiveSession,
            isBusy,
            isInputReadOnly,
            hasUnresolvedQuestion,
            requestSignal
        );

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
     * 根据当前会话状态更新输入区提示及可用操作
     * @param {import("../../components/agent-store.js").LoadedSession} activeSession 已加载的会话
     */
    updateSessionNotice(activeSession) {
        const { summary, damaged: isDamaged } = activeSession;
        if (isDamaged) {
            this.#composer.showNotice("当前会话存在缺失或损坏的轮次，已设为只读状态。可从损坏轮次前的回答分叉，或删除整个会话。");
            return;
        }

        if (summary.pending != null) {
            this.#composer.showNotice("上次请求未完成，请选择恢复或丢弃上次的问题。",
                createButton({ text: "恢复上次问题", className: "agent-action" }, () => this.#callbacks.onResolvePendingQuestion(true)),
                createButton({ text: "丢弃上次问题", className: "agent-action" }, () => this.#callbacks.onResolvePendingQuestion(false)));
            return;
        }

        if (summary.lastRound >= this.#maxRounds && !this.#composer.isEditingLastRound) {
            this.#composer.showNotice(`当前会话共有 ${summary.lastRound} 个轮次，达到最大轮次 ${this.#maxRounds} 轮，请新建对话，也可编辑、删除最后一轮。`);
            return;
        }

        this.#composer.showNotice();
    }
}