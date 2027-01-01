/** @import { AgentProviderOptions } from "./chat.js" */
/** @import { AgentProviderInfo, AgentProviderSettings } from "./provider-storage.js" */

import { showConfirmDialog } from "../../components/confirm-dialog.js";
import { getErrorMessage } from "../../components/problem-details.js";
import * as providerStorage from "./provider-storage.js";

/** 管理 Agent 页面的模型设置表单 */
export class AgentProviderForm {
    /** 模型设置面板 */
    panel = /** @type {HTMLDetailsElement} */ (document.getElementById("agent-provider"));
    /** 模型配置操作状态变化时通知页面的回调 */
    #onBusyChange;
    /** 模型服务接口地址输入框 */
    #endpointInput = /** @type {HTMLInputElement} */ (document.getElementById("agent-endpoint"));
    /** 模型名称输入框 */
    #modelInput = /** @type {HTMLInputElement} */ (document.getElementById("agent-model"));
    /** API Key 输入框 */
    #apiKeyInput = /** @type {HTMLInputElement} */ (document.getElementById("agent-api-key"));
    /** 手动填写模型配置的输入区 */
    #manualFieldset = /** @type {HTMLFieldSetElement} */ (this.panel.querySelector("fieldset"));
    /** 已保存的配置展示区 */
    #savedProviderDetails = /** @type {HTMLDivElement} */ (document.getElementById("agent-saved-provider"));
    /** 模型配置操作区 */
    #providerControls = /** @type {HTMLElement} */ (this.panel.querySelector(".agent-controls"));
    /** 配置来源切换按钮 */
    #switchButton = /** @type {HTMLButtonElement} */ (document.getElementById("agent-switch-provider"));
    /** 将配置保存到当前账号的按钮 */
    #saveButton = /** @type {HTMLButtonElement} */ (document.getElementById("agent-save-provider"));
    /** 删除已保存配置的按钮 */
    #deleteButton = /** @type {HTMLButtonElement} */ (document.getElementById("agent-delete-provider"));
    /** 模型配置操作的错误提示容器 */
    #errorMessage = /** @type {HTMLElement} */ (this.panel.querySelector('[role="alert"]'));

    /**
     * 绑定模型配置输入框和操作按钮
     * @param {(isBusy: boolean) => void} onBusyChange 通知页面模型配置操作开始或结束
     */
    constructor(onBusyChange) {
        this.#onBusyChange = onBusyChange;

        // 输入时更新保存按钮状态，失焦后再暂存整组配置
        this.#manualFieldset.addEventListener("input", () => {
            this.#errorMessage.hidden = true;
            this.#saveButton.disabled = this.#findInvalidInput() != null;
        });
        this.#manualFieldset.addEventListener("blur", () => {
            if (!providerStorage.saveTemporarySettings(this.#readManualSettings())) {
                this.#showError("无法更新当前标签页的暂存配置，刷新后可能恢复之前的输入。");
            }
        }, true);

        // 切回手动填写时沿用公开字段，使用账号配置时重新向服务器读取
        this.#switchButton.addEventListener("click", () => {
            if (this.#manualFieldset.disabled) {
                this.switchToManualInput();
            } else {
                void this.#runProviderOperation(async () => {
                    const providerInfo = await providerStorage.getSavedInfo();
                    this.#switchToSavedProvider(providerInfo);
                    this.#clearTemporarySettings();
                });
            }
        });

        // 保存成功后使用服务器返回的配置，再清除当前标签页的暂存
        this.#saveButton.addEventListener("click", () => this.#runProviderOperation(async () => {
            const providerInfo = await providerStorage.saveSettings(this.#readManualSettings());
            this.#switchToSavedProvider(providerInfo);
            this.#clearTemporarySettings();
        }));
        this.#deleteButton.addEventListener("click", () => this.#runProviderOperation(() => this.#deleteSavedProvider()));
    }

    /**
     * 初始化模型设置面板
     * @param {AgentProviderInfo|null} savedProvider 页面加载时取得的接口地址和模型名称
     */
    initialize(savedProvider) {
        // 优先恢复当前标签页的输入，未暂存时使用账号配置或默认值
        const temporarySettings = providerStorage.loadTemporarySettings();
        if (temporarySettings == null && savedProvider != null) {
            this.#switchToSavedProvider(savedProvider);
        } else {
            this.#endpointInput.value = temporarySettings?.endpoint ?? "https://api.deepseek.com";
            this.#modelInput.value = temporarySettings?.model ?? "deepseek-flash";
            this.#apiKeyInput.value = temporarySettings?.apiKey ?? "";
            this.#setProviderMode(false);
        }
        this.#switchButton.disabled = false;
        this.panel.open = !this.#manualFieldset.disabled && this.#apiKeyInput.value === "";
    }

    /**
     * 限制配置修改，允许展开面板和复制配置信息
     * @param {boolean} readOnly 是否只允许查看配置
     */
    setReadOnly(readOnly) {
        this.#providerControls.inert = readOnly;
        this.#endpointInput.readOnly = readOnly;
        this.#modelInput.readOnly = readOnly;
        this.#apiKeyInput.readOnly = readOnly;

        // 退出只读状态后重新检查输入，删除账号配置时密钥已被清空
        if (!readOnly) {
            this.#saveButton.disabled = this.#manualFieldset.disabled || this.#findInvalidInput() != null;
        }
    }

    /** 展开模型设置面板并切回手动填写 */
    switchToManualInput() {
        this.#setProviderMode(false);
        this.panel.open = true;
    }

    /**
     * 准备本轮对话的模型配置
     * @returns {AgentProviderOptions|null} 对话配置，校验失败时返回 null
     */
    prepareProviderOptions() {
        if (this.#manualFieldset.disabled) {
            return { useSavedProvider: true };
        }

        // 展开面板，让首个无效控件能够获得焦点
        const invalidInput = this.#findInvalidInput();
        if (invalidInput != null) {
            this.panel.open = true;
            invalidInput.reportValidity();
            return null;
        }
        return { useSavedProvider: false, provider: this.#readManualSettings() };
    }

    /**
     * 暂停配置修改和问题发送并处理模型配置操作期间发生的异常
     * @param {() => Promise<void>} operation 模型配置操作
     * @returns {Promise<void>} 配置操作结束后完成
     */
    async #runProviderOperation(operation) {
        // 重试期间保留原提示，成功切换配置后清除，失败时直接更新
        this.setReadOnly(true);
        this.#onBusyChange(true);
        try {
            await operation();
        } catch (error) {
            this.#showError(getErrorMessage(error, "模型配置操作失败，请稍后重试。"));
        } finally {
            this.setReadOnly(false);
            this.#onBusyChange(false);
        }
    }

    /**
     * 确认删除账号配置并在删除成功后切回手动填写
     * @returns {Promise<void>} 用户取消或删除完成后结束
     */
    async #deleteSavedProvider() {
        const { confirmed } = await showConfirmDialog({
            title: "删除已保存配置",
            message: "确认删除当前账号保存的接口地址、模型名称和 API Key 吗？",
            confirmButtonText: "删除",
            variant: "danger"
        });
        if (confirmed) {
            await providerStorage.deleteSettings();
            this.switchToManualInput();
        }
    }

    /** 清除当前标签页暂存的配置和密钥，失败时提示用户并保留已生效的账号配置 */
    #clearTemporarySettings() {
        if (!providerStorage.clearTemporarySettings()) {
            this.#showError("已使用账号配置，但未能清除当前标签页暂存的配置和 API Key。");
        }
    }

    /**
     * 切换到账号配置并清空密钥输入框
     * @param {AgentProviderInfo} providerInfo 已保存的接口地址和模型名称
     */
    #switchToSavedProvider(providerInfo) {
        // 回填公开字段供切回手动填写时使用，账号密钥始终由服务器读取
        this.#endpointInput.value = providerInfo.endpoint;
        this.#modelInput.value = providerInfo.model;
        this.#apiKeyInput.value = "";
        const [endpoint, model] = this.#savedProviderDetails.querySelectorAll("dd");
        endpoint.textContent = providerInfo.endpoint;
        model.textContent = providerInfo.model;
        this.#setProviderMode(true);
    }

    /**
     * 按配置来源切换输入区、公开信息和可用操作
     * @param {boolean} useSavedProvider 是否使用账号配置
     */
    #setProviderMode(useSavedProvider) {
        this.#errorMessage.hidden = true;
        // 用手动输入区的禁用状态标识配置来源
        this.#manualFieldset.hidden = useSavedProvider;
        this.#manualFieldset.disabled = useSavedProvider;
        this.#savedProviderDetails.hidden = !useSavedProvider;
        this.#switchButton.textContent = useSavedProvider ? "手动填写" : "使用已保存配置";
        this.#saveButton.hidden = useSavedProvider;
        this.#saveButton.disabled = useSavedProvider || this.#findInvalidInput() != null;
        this.#deleteButton.hidden = !useSavedProvider;
    }

    /**
     * 读取手动填写的整组模型配置
     * @returns {AgentProviderSettings} 去除首尾空白后的输入内容
     */
    #readManualSettings() {
        return {
            endpoint: this.#endpointInput.value.trim(),
            model: this.#modelInput.value.trim(),
            apiKey: this.#apiKeyInput.value.trim()
        };
    }

    /**
     * 查找首个未通过原生表单校验的输入框
     * @returns {HTMLInputElement|undefined} 首个无效输入框，全部有效时返回 undefined
     */
    #findInvalidInput() {
        return [this.#endpointInput, this.#modelInput, this.#apiKeyInput].find(field => !field.validity.valid);
    }

    /**
     * 显示模型配置操作的错误提示
     * @param {string} message 错误说明
     */
    #showError(message) {
        this.#errorMessage.textContent = message;
        this.#errorMessage.hidden = false;
    }
}