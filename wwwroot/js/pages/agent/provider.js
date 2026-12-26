/** 管理 Agent 页面的模型设置表单 */
export class AgentProviderForm {
    /** 模型设置面板 */
    panel = /** @type {HTMLDetailsElement} */ (document.getElementById("agent-provider"));
    /** 模型配置存储 */
    #settings;
    /** 模型服务接口地址 */
    #endpoint = /** @type {HTMLInputElement} */ (document.getElementById("agent-endpoint"));
    /** 请求使用的模型名称 */
    #model = /** @type {HTMLInputElement} */ (document.getElementById("agent-model"));
    /** 模型服务的 API Key */
    #apiKey = /** @type {HTMLInputElement} */ (document.getElementById("agent-api-key"));

    /**
     * 绑定模型配置存储
     * @param {import("../../components/agent-settings.js").AgentSettings} settings 当前账号的模型设置
     */
    constructor(settings) {
        this.#settings = settings;
        // 统一监听面板内的输入变化，保存用户当前填写的配置
        this.panel.addEventListener("input", () => this.#save());
    }

    /** 回填模型设置，缺少密钥时展开面板 */
    load() {
        const provider = this.#settings.load();
        this.#endpoint.value = provider.endpoint;
        this.#model.value = provider.model;
        this.#apiKey.value = provider.apiKey;
        this.panel.open = provider.apiKey === "";
    }

    /**
     * 保存表单中的模型配置
     * @returns {import("../../components/agent-settings.js").Provider} 实际生效的模型配置
     */
    #save() {
        // 直接返回标准化后的配置，避免回写控件干扰连续输入
        return this.#settings.save({
            endpoint: this.#endpoint.value,
            model: this.#model.value,
            apiKey: this.#apiKey.value
        });
    }

    /**
     * 保存并校验发送请求所需的模型配置
     * @returns {import("../../components/agent-settings.js").Provider|null} 校验成功的配置，失败时聚焦首个无效字段并返回 null
     */
    prepare() {
        // 先保存当前输入，再按表单顺序定位首个无效字段
        const provider = this.#save();
        const invalid = [this.#endpoint, this.#model, this.#apiKey].find(field => field.value.trim() === "" || !field.validity.valid);
        if (invalid == null) {
            return provider;
        }

        // 展开面板并提前解除交互限制，让首个无效控件能够获得焦点
        this.panel.open = true;
        this.panel.inert = false;
        invalid.focus();
        return null;
    }
}