/** 停止输入后等待保存的毫秒数 */
const saveDelayMs = 400;
/** 连续输入时两次草稿保存之间的最长等待毫秒数 */
const maxSaveDelayMs = 2000;

/** 合并连续输入并协调当前页面的草稿写入 */
export class AgentDraftWriter {
    /** 会话存储 */
    #store;
    /** 草稿保存失败时的页面提示回调 */
    #onSaveError;
    /** @type {{timerId: number, saveDeadline: number, saveDraft: () => void}|null} 已安排的写入及最迟保存时间 */
    #scheduledSave = null;
    /** @type {Promise<unknown>} 最近一次草稿写入的完成信号 */
    #lastWrite = Promise.resolve();

    /**
     * 绑定会话存储和写入失败提示
     * @param {import("../../components/agent-store.js").AgentStore} store 会话存储
     * @param {() => void} onSaveError 保存失败时通知页面
     */
    constructor(store, onSaveError) {
        this.#store = store;
        this.#onSaveError = onSaveError;
    }

    /**
     * 安排当前草稿的延迟保存，清空输入时立即删除草稿
     * @param {import("../../components/agent-store.js").SessionSummary} sessionSummary 输入所属的会话摘要
     * @param {string} draftText 已确认的输入原文
     * @param {boolean} isEditingLastRound 是否编辑最后一轮
     */
    scheduleSave(sessionSummary, draftText, isEditingLastRound) {
        // 固定本次输入的会话和原文，定时器触发时输入框内可能已有新的候选文字
        const saveDraft = () => this.saveNow(sessionSummary, draftText, isEditingLastRound);
        // 沿用本批首次输入的截止时间，持续打字时也能定期保存
        const now = performance.now();
        const saveDeadline = this.#scheduledSave?.saveDeadline ?? now + maxSaveDelayMs;
        const remainingMs = saveDeadline - now;
        if (draftText === "" || remainingMs <= 0) {
            saveDraft();
            return;
        }
        clearTimeout(this.#scheduledSave?.timerId);
        const timerId = window.setTimeout(saveDraft, Math.min(saveDelayMs, remainingMs));
        this.#scheduledSave = { timerId, saveDeadline, saveDraft };
    }

    /**
     * 取消延迟保存并立即写入草稿
     * @param {import("../../components/agent-store.js").SessionSummary} sessionSummary 输入所属的会话摘要
     * @param {string} draftText 输入原文，空字符串表示清除草稿
     * @param {boolean} isEditingLastRound 是否编辑最后一轮
     */
    saveNow(sessionSummary, draftText, isEditingLastRound) {
        clearTimeout(this.#scheduledSave?.timerId);
        this.#scheduledSave = null;
        const draft = draftText === "" ? null : {
            text: draftText,
            editing: isEditingLastRound,
            revision: sessionSummary.revision
        };

        // 只等待写入完成，避免用异步返回的摘要替换页面上的当前会话
        this.#lastWrite = this.#store.updateSessionInput(sessionSummary, { draft }).catch(this.#onSaveError);
    }

    /**
     * 立即写入待保存的草稿并返回最近一次写入的完成信号
     * @returns {Promise<unknown>} 最近一次草稿写入的完成信号
     */
    flush() {
        // 提前执行已安排的写入，避免切换会话或更新轮次后再写入旧草稿
        this.#scheduledSave?.saveDraft();
        return this.#lastWrite;
    }
}