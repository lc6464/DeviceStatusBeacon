import { newId } from "./store.js";

/** 当前页面是否能通过 Web Locks 独占会话 */
export const supportsSessionLocks = navigator.locks != null;
/** 当前标签页上次选中会话的存储键 */
export const activeSessionStorageKey = "deviceStatusBeacon.agent.activeSession";

/** 管理当前页面的会话列表、已打开的会话及其独占锁 */
export class AgentSessionManager {
    /** 会话存储 */
    #store;
    /** @type {import("./store.js").SessionSummary[]} 按最近更新时间倒序排列的会话摘要 */
    sessionSummaries = [];
    /** @type {import("./store.js").LoadedSession|null} 已打开的会话，未加载或被占用时为空 */
    activeSession = null;
    /** @type {(() => void)|null} 当前会话的独占锁释放函数 */
    #releaseHeldLock = null;

    /**
     * 绑定当前页面使用的会话存储
     * @param {import("./store.js").AgentStore} store 会话存储
     */
    constructor(store) {
        this.#store = store;
    }

    /**
     * 新建空会话或复制指定轮次及之前的记录
     * @param {number} forkRoundNumber 分叉的末轮序号，零表示新建空会话
     * @returns {Promise<string>} 新会话 ID
     */
    createSession(forkRoundNumber) {
        const source = forkRoundNumber > 0 ? this.activeSession.summary : null;
        return this.#store.createSession(source, forkRoundNumber);
    }

    /** 释放当前会话的独占锁，保留已加载的会话数据 */
    releaseSessionLock() {
        this.#releaseHeldLock?.();
        this.#releaseHeldLock = null;
    }

    /**
     * 从最新会话列表中确定下一步要打开的会话 ID
     * @param {string|null} sessionId 优先打开的会话 ID
     * @returns {Promise<string|undefined>} 即将打开的会话 ID，列表为空时返回 undefined
     */
    async prepareSessionSelection(sessionId) {
        // 释放原会话的锁并清空选中状态，目标会话由 openSession 加载
        this.releaseSessionLock();
        this.activeSession = null;

        // 刷新列表并优先选择指定会话，未指定或已删除时选取最近更新的会话
        this.sessionSummaries = await this.#store.listSessions();
        return this.sessionSummaries.some(session => session.id === sessionId) ? sessionId : this.sessionSummaries[0]?.id;
    }

    /**
     * 打开选中的会话并处理上次未完成的提问
     * @param {string} sessionId 目标会话 ID
     * @returns {Promise<"locked"|"opened"|"interrupted">} 会话被占用、正常打开或打开时发现中断请求
     */
    async openSession(sessionId) {
        // 在支持 Web Locks 的环境中先尝试独占会话
        // 被其他标签页占用时只显示重试入口，不加载会话内容
        if (supportsSessionLocks) {
            this.#releaseHeldLock = await this.#store.tryLockSession(sessionId);
            if (this.#releaseHeldLock == null) {
                return "locked";
            }
        }

        try {
            this.activeSession = await this.#store.loadSession(sessionId);
            sessionStorage.setItem(activeSessionStorageKey, sessionId);
            // 在独占完好会话后自动恢复未完成的问题
            // 未持有锁时，其他标签页可能仍在等待回答
            const { summary, damaged: isDamaged } = this.activeSession;
            if (summary.pending == null || isDamaged || this.#releaseHeldLock == null) {
                return "opened";
            }
            // 仅在草稿为空时自动恢复，否则保留两份输入供用户选择
            if (summary.draft == null || summary.draft.text === "") {
                await this.restorePendingQuestionAsDraft();
            }
            return "interrupted";
        } catch (error) {
            // 打开失败时立即释放已取得的锁，交由页面显示原始错误
            this.releaseSessionLock();
            this.activeSession = null;
            throw error;
        }
    }

    /** 删除当前会话及其全部轮次和输入记录 */
    deleteActiveSession() {
        return this.#store.removeSession(this.activeSession.summary);
    }

    /** 删除末轮并返回需要重新加载的会话 ID */
    async deleteLastRound() {
        const { summary } = this.activeSession;
        await this.#store.removeLastRound(summary);
        return summary.id;
    }

    /**
     * 保存本次请求的待处理问题并清空原草稿
     * @param {string} questionText 提问原文
     * @param {boolean} isEditingLastRound 是否替换最后一轮
     * @returns {Promise<import("./store.js").PendingQuestion>} 本次请求的待处理问题
     */
    async savePendingQuestion(questionText, isEditingLastRound) {
        // 记录发送时的轮次版本和独立请求标识，供保存回答时核对
        const { summary } = this.activeSession;
        const pendingQuestion = {
            id: newId(),
            text: questionText,
            editing: isEditingLastRound,
            revision: summary.revision
        };
        this.activeSession.summary = await this.#store.updateSessionInput(summary, { pending: pendingQuestion, draft: null });
        return pendingQuestion;
    }

    /** 将待处理问题保存为草稿并清除请求记录 */
    async restorePendingQuestionAsDraft() {
        const { summary } = this.activeSession;
        // 同时恢复原始输入及其编辑状态
        const pendingQuestion = summary.pending;
        const draft = {
            text: pendingQuestion.text,
            editing: pendingQuestion.editing,
            revision: pendingQuestion.revision
        };
        this.activeSession.summary = await this.#store.updateSessionInput(summary, { draft, pending: null });
    }

    /** 丢弃未完成的问题，保留当前草稿 */
    discardPendingQuestion() {
        return this.#store.updateSessionInput(this.activeSession.summary, { pending: null });
    }

    /**
     * 保存已完成的轮次并同步当前会话和摘要列表
     * @param {import("./round.js").CompletedRound} completedRound 已接收的有效轮次，外部应当保证其有效
     */
    async saveCompletedRound(completedRound) {
        const { rounds, summary: currentSummary } = this.activeSession;
        const { summary, savedRound } = await this.#store.saveRound(currentSummary, completedRound);
        // 事务提交后才替换末轮或追加新轮次，随后将会话移至列表首位
        if (currentSummary.pending.editing) {
            rounds[rounds.length - 1] = savedRound;
        } else {
            rounds.push(savedRound);
        }
        // 只有完整会话能保存回答，写入事务已确认末轮在分叉容量内
        this.activeSession.lastForkableRound = savedRound.number;
        this.activeSession.summary = summary;
        this.sessionSummaries = [summary, ...this.sessionSummaries.filter(session => session.id !== summary.id)];
    }
}