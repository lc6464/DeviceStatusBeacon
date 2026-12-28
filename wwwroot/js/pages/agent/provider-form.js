/** @import { AgentProviderStorage, Provider } from "./provider-storage.js" */

/** 管理 Agent 页面的模型设置表单 */
export class AgentProviderForm {
    /** 模型设置面板 */
    panel = /** @type {HTMLDetailsElement} */ (document.getElementById("agent-provider"));
    /** 模型配置存储 */
    #providerStorage;
    /** 模型服务接口地址 */
    #endpointInput = /** @type {HTMLInputElement} */ (document.getElementById("agent-endpoint"));
    /** 请求使用的模型名称 */
    #modelInput = /** @type {HTMLInputElement} */ (document.getElementById("agent-model"));
    /** 模型服务的 API Key */
    #apiKeyInput = /** @type {HTMLInputElement} */ (document.getElementById("agent-api-key"));

    /**
     * 绑定模型配置存储并注册输入框失焦时的保存操作
     * @param {AgentProviderStorage} providerStorage 当前账号的模型配置存储
     */
    constructor(providerStorage) {
        this.#providerStorage = providerStorage;
        // 仅在输入框失焦时保存对应设置，修改接口地址时保留当前密钥
        const saveProvider = () => providerStorage.saveProvider(this.#endpointInput.value.trim(), this.#modelInput.value.trim());
        this.#endpointInput.addEventListener("blur", saveProvider);
        this.#modelInput.addEventListener("blur", saveProvider);
        this.#apiKeyInput.addEventListener("blur", () => providerStorage.saveApiKey(this.#apiKeyInput.value.trim()));
    }

    /** 回填模型设置，缺少密钥时展开面板 */
    load() {
        const provider = this.#providerStorage.load();
        this.#endpointInput.value = provider.endpoint;
        this.#modelInput.value = provider.model;
        this.#apiKeyInput.value = provider.apiKey;
        this.panel.open = provider.apiKey === "";
    }

    /**
     * 校验并读取本次请求使用的模型配置
     * @returns {Provider|null} 校验成功的配置，失败时聚焦首个无效字段并返回 null
     */
    prepare() {
        const invalidField = [this.#endpointInput, this.#modelInput, this.#apiKeyInput].find(field => !field.validity.valid);
        if (invalidField == null) {
            return {
                endpoint: this.#endpointInput.value.trim(),
                model: this.#modelInput.value.trim(),
                apiKey: this.#apiKeyInput.value.trim()
            };
        }

        // 展开面板并提前解除交互限制，让首个无效控件能够获得焦点
        this.panel.open = true;
        this.panel.inert = false;
        invalidField.reportValidity();
        return null;
    }
}