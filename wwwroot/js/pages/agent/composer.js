/** 管理 Agent 页面的消息输入和操作提示 */
export class AgentComposer {
    /** 消息发送表单 */
    #form = /** @type {HTMLFormElement} */ (document.getElementById("agent-composer"));
    /** 消息输入框 */
    #input = /** @type {HTMLTextAreaElement} */ (document.getElementById("agent-message"));
    /** 发送或重新发送按钮 */
    #submitButton = /** @type {HTMLButtonElement} */ (this.#form.querySelector('button[type="submit"]'));
    /** 停止当前请求的按钮 */
    #stopButton = /** @type {HTMLButtonElement} */ (document.getElementById("agent-stop"));
    /** 末轮编辑提示及取消按钮 */
    #editBanner = document.getElementById("agent-edit");
    /** 当前会话的操作提示 */
    #notice = document.getElementById("agent-session-notice");
    /** 请求进度和错误信息 */
    #status = this.#form.querySelector('[role="status"]');
    /** 当前输入是否替换最后一轮 */
    #editing = false;
    /** 会话状态是否允许提交非空问题 */
    #canSubmit = false;
    /** 输入法是否仍在组合文字 */
    #composing = false;

    /**
     * 绑定输入区操作，交由页面协调草稿和请求
     * @param {object} callbacks 输入区事件回调
     * @param {() => void} callbacks.onInput 用户确认输入后安排保存
     * @param {() => void} callbacks.onCancelEdit 取消末轮编辑
     * @param {() => Promise<void>} callbacks.onSubmit 提交当前问题
     * @param {() => void} callbacks.onStop 取消当前请求
     */
    constructor(callbacks) {
        // 选词期间暂停提交和草稿更新，组合结束后读取已确认的文字
        this.#input.addEventListener("compositionstart", () => {
            this.#composing = true;
            this.#updateSubmitButtonState();
        });
        this.#input.addEventListener("compositionend", () => {
            this.#composing = false;
            this.#updateSubmitButtonState();
            callbacks.onInput();
        });
        this.#input.addEventListener("input", event => {
            const { isComposing } = /** @type {InputEvent} */ (event);
            if (!isComposing) {
                this.#updateSubmitButtonState();
                callbacks.onInput();
            }
        });

        // 按回车时走表单提交流程，保留换行和输入法选词操作
        this.#input.addEventListener("keydown", event => {
            if (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.isComposing) {
                event.preventDefault();
                if (!this.#submitButton.disabled) {
                    this.#form.requestSubmit();
                }
            }
        });

        // 通过表单统一处理回车和按钮提交，由页面协调请求和草稿保存
        this.#form.addEventListener("submit", async event => {
            event.preventDefault();
            if (!this.#submitButton.disabled) {
                await callbacks.onSubmit();
            }
        });

        // 停止请求时立即禁用按钮，取消编辑则交由页面清除草稿
        this.#stopButton.addEventListener("click", () => {
            this.#stopButton.disabled = true;
            callbacks.onStop();
        });
        document.getElementById("agent-cancel-edit").addEventListener("click", callbacks.onCancelEdit);
    }

    /** 保留空白和换行的输入原文 */
    get text() {
        return this.#input.value;
    }

    /** 当前是否正在编辑最后一轮 */
    get isEditingLastRound() {
        return this.#editing;
    }

    /**
     * 回填输入内容和编辑状态，由调用方决定是否保存草稿
     * @param {string} text 输入原文
     * @param {boolean} [editing] 是否编辑最后一轮
     */
    setInput(text, editing = false) {
        this.#input.value = text;
        this.#editing = editing;
        this.#updateSubmitButtonState();
    }

    /**
     * 将焦点移至输入末尾
     * @param {boolean} [scroll] 是否将整个输入区域滚动到可见范围
     */
    focus(scroll = false) {
        this.#input.focus();
        this.#input.setSelectionRange(this.text.length, this.text.length);
        if (scroll) {
            this.#form.scrollIntoView({ block: "nearest" });
        }
    }

    /** 根据会话状态、输入法组合状态和输入内容更新发送按钮的可用性 */
    #updateSubmitButtonState() {
        this.#submitButton.disabled = !this.#canSubmit || this.#composing || this.text.trim() === "";
    }

    /**
     * 根据会话状态及请求进度更新输入控件
     * @param {boolean} hasActiveSession 是否已打开会话
     * @param {boolean} isBusy 是否正在执行会话操作
     * @param {boolean} isInputReadOnly 是否因会话损坏或已满而禁止输入
     * @param {boolean} hasUnresolvedQuestion 是否需要先处理上次的问题
     * @param {AbortSignal} [requestSignal] 当前对话请求的取消信号，无请求时省略
     */
    updateControls(hasActiveSession, isBusy, isInputReadOnly, hasUnresolvedQuestion, requestSignal) {
        const isRequestActive = requestSignal != null;

        // 未打开会话时禁用输入框，会话只读时仍允许选择和复制文字
        // 切换会话和提交结果时暂停输入，等待回答时允许填写下一条草稿
        this.#input.disabled = !hasActiveSession;
        this.#input.inert = isBusy && !isRequestActive;
        this.#input.readOnly = isInputReadOnly;

        // 仅在编辑末轮且尚未发送时显示编辑提示
        // 执行会话操作期间禁止取消编辑或处理上次未完成的问题
        this.#editBanner.hidden = !this.#editing || isRequestActive;
        this.#editBanner.inert = isBusy;
        this.#notice.inert = isBusy;

        // 根据编辑状态切换发送文案，请求期间隐藏发送按钮
        this.#submitButton.textContent = this.#editing ? "重新发送" : "发送";
        this.#submitButton.hidden = isRequestActive;

        // 请求期间显示停止按钮，发出取消信号后禁止重复停止
        this.#stopButton.hidden = !isRequestActive;
        this.#stopButton.disabled = requestSignal?.aborted === true;

        // 记录会话是否允许发送，再结合输入内容和选词状态更新按钮
        // 后续打字时只需重新检查输入框，无需刷新整个页面
        this.#canSubmit = hasActiveSession && !isBusy && !isInputReadOnly && !hasUnresolvedQuestion;
        this.#updateSubmitButtonState();
    }

    /**
     * 更新输入区状态文字及错误样式
     * @param {string} [text] 状态说明，省略时清空
     * @param {boolean} [error] 是否显示为错误
     */
    showStatus(text = "", error = false) {
        this.#status.textContent = text;
        this.#status.classList.toggle("agent-error", error);
    }

    /**
     * 替换当前会话的操作提示，保留页面常驻警告
     * @param {string} [text] 提示文字，省略时隐藏
     * @param {...HTMLButtonElement} buttons 与提示关联的操作按钮
     */
    showNotice(text = "", ...buttons) {
        this.#notice.hidden = text === "";
        this.#notice.replaceChildren(text, ...buttons);
    }
}