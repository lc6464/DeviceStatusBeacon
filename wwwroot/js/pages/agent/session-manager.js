/** @import { CompletedRound } from "./round.js" */
/** @import { AgentSessionStore, Draft, LoadedSession, SessionSummary } from "./session-store.js" */

/** 当前页面是否能通过 Web Locks 独占会话 */
export const supportsSessionLocks = navigator.locks != null;

/**
 * 获取列表、标题栏和删除提示共用的会话标题
 * @param {SessionSummary} sessionSummary 会话摘要
 * @returns {string} 会话标题或空会话的默认名称
 */
export function getSessionTitle(sessionSummary) {
    return sessionSummary.title === "" ? "新会话" : sessionSummary.title;
}

/** 管理当前页面的会话列表、已打开的会话及其独占锁 */
export class AgentSessionManager {
    /** 会话存储 */
    #sessionStore;
    /** @type {SessionSummary[]} 按最近更新时间倒序排列的会话摘要 */
    sessionSummaries = [];
    /** @type {LoadedSession|null} 已打开的会话，未加载或被占用时为空 */
    activeSession = null;
    /** @type {(() => void)|null} 当前会话的独占锁释放函数 */
    #releaseHeldLock = null;

    /**
     * 绑定当前页面使用的会话存储
     * @param {AgentSessionStore} sessionStore 会话存储
     */
    constructor(sessionStore) {
        this.#sessionStore = sessionStore;
    }

    /**
     * 新建空会话或复制指定轮次及之前的记录
     * @param {number} forkRoundNumber 分叉的末轮序号，零表示新建空会话
     * @returns {Promise<string>} 新会话 ID
     */
    createSession(forkRoundNumber) {
        const sourceSummary = forkRoundNumber > 0 ? this.activeSession.sessionSummary : null;
        return this.#sessionStore.createSession(sourceSummary, forkRoundNumber);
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
        this.sessionSummaries = await this.#sessionStore.listSessions();
        return this.sessionSummaries.some(sessionSummary => sessionSummary.sessionId === sessionId)
            ? sessionId
            : this.sessionSummaries[0]?.sessionId;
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
            this.#releaseHeldLock = await this.#sessionStore.tryLockSession(sessionId);
            if (this.#releaseHeldLock == null) {
                return "locked";
            }
        }

        try {
            this.activeSession = await this.#sessionStore.loadSession(sessionId);
            // 在独占完好会话后自动恢复未完成的问题
            // 未持有锁时，其他标签页可能仍在等待回答
            const { sessionSummary, isDamaged } = this.activeSession;
            if (sessionSummary.pending == null || isDamaged || this.#releaseHeldLock == null) {
                return "opened";
            }
            // 仅在草稿为空时自动恢复，否则保留两份输入供用户选择
            if (sessionSummary.draft == null || sessionSummary.draft.text === "") {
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
        return this.#sessionStore.removeSession(this.activeSession.sessionSummary);
    }

    /** 删除末轮并返回需要重新加载的会话 ID */
    async deleteLastRound() {
        const { sessionSummary } = this.activeSession;
        await this.#sessionStore.removeLastRound(sessionSummary);
        return sessionSummary.sessionId;
    }

    /**
     * 保存本次请求的待处理问题并清空原草稿
     * @param {string} questionText 提问原文
     * @param {boolean} isEditingLastRound 是否替换最后一轮
     * @returns {Promise<Draft>} 本次请求的待处理问题
     */
    async savePendingQuestion(questionText, isEditingLastRound) {
        const { sessionSummary } = this.activeSession;
        const pendingQuestion = { text: questionText, isEditingLastRound };
        this.activeSession.sessionSummary = await this.#sessionStore.updateSessionInput(sessionSummary, { pending: pendingQuestion, draft: null });
        return pendingQuestion;
    }

    /** 将待处理问题保存为草稿并清除请求记录 */
    async restorePendingQuestionAsDraft() {
        const { sessionSummary } = this.activeSession;
        // 同时恢复原始输入及其编辑状态
        this.activeSession.sessionSummary = await this.#sessionStore.updateSessionInput(sessionSummary, { draft: sessionSummary.pending, pending: null });
    }

    /** 丢弃未完成的问题，保留当前草稿 */
    discardPendingQuestion() {
        return this.#sessionStore.updateSessionInput(this.activeSession.sessionSummary, { pending: null });
    }

    /**
     * 保存已完成的轮次并同步当前会话和摘要列表
     * @param {CompletedRound} completedRound 已接收的有效轮次，外部应当保证其有效
     */
    async saveCompletedRound(completedRound) {
        const { loadedRounds, sessionSummary } = this.activeSession;
        const { updatedSummary, savedRound } = await this.#sessionStore.saveRound(sessionSummary, completedRound);
        // 事务提交后再替换末轮或追加新轮次
        if (sessionSummary.pending.isEditingLastRound) {
            loadedRounds[loadedRounds.length - 1] = savedRound;
        } else {
            loadedRounds.push(savedRound);
        }
        // 更新可分叉的末轮序号和会话摘要，并将当前会话移至列表首位
        this.activeSession.lastForkableRoundNumber = savedRound.roundNumber;
        this.activeSession.sessionSummary = updatedSummary;
        this.sessionSummaries = [
            updatedSummary,
            ...this.sessionSummaries.filter(listedSummary => listedSummary.sessionId !== updatedSummary.sessionId)
        ];
    }
}