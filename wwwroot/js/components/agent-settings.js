/** @typedef {{endpoint: string, model: string, apiKey: string}} Provider 单次请求使用的模型配置 */

const providerKey = "deviceStatusBeacon.agent.provider";
const secretKey = "deviceStatusBeacon.agent.apiKey";

/**
 * 读取浏览器中的 JSON 配置，无法解析时允许重新填写
 * @param {Storage} storage 浏览器存储区域
 * @param {string} name 配置键名
 */
function storedConfig(storage, name) {
    try {
        const value = storage.getItem(name);
        return value == null ? null : JSON.parse(value);
    } catch {
        return null;
    }
}

/** 管理模型设置表单及密钥与账号、接口地址的绑定 */
export class AgentSettings {
    /** 当前登录用户的标识 */
    #userId;
    /** 当前密钥所绑定的接口地址 */
    #keyEndpoint = "";
    #endpoint = /** @type {HTMLInputElement} */ (document.getElementById("agent-endpoint"));
    #model = /** @type {HTMLInputElement} */ (document.getElementById("agent-model"));
    #key = /** @type {HTMLInputElement} */ (document.getElementById("agent-api-key"));

    /**
     * 绑定当前登录用户的模型设置
     * @param {string} userId 当前用户 ID
     */
    constructor(userId) {
        this.#userId = userId;
    }

    /** 恢复模型配置，仅加载当前标签页中账号与接口均匹配的密钥 */
    load() {
        // 从本地配置恢复接口和模型，缺少配置时使用默认值
        const config = storedConfig(localStorage, providerKey);
        this.#endpoint.value = config?.endpoint ?? "https://api.deepseek.com";
        this.#model.value = config?.model ?? "deepseek-flash";
        this.#keyEndpoint = this.#endpoint.value.trim();

        // 仅回填与当前账号及接口地址匹配的密钥，清除不匹配的会话存储记录
        const secret = storedConfig(sessionStorage, secretKey);
        if (secret != null && secret.userId === this.#userId && secret.endpoint === this.#keyEndpoint) {
            this.#key.value = secret.apiKey;
        } else {
            sessionStorage.removeItem(secretKey);
        }
    }

    /** 当前表单是否已填入密钥 */
    get hasKey() {
        return this.#key.value !== "";
    }

    /**
     * 恢复会话绑定的模型，地址变动时仍通过保存流程清除密钥
     * @param {import("./agent-store.js").SessionSummary} session 已有对话的会话摘要
     */
    restore(session) {
        this.#endpoint.value = session.endpoint;
        this.#model.value = session.model;
        this.save();
    }

    /**
     * 保存模型配置和当前标签页的密钥
     * @returns {Provider} 去除首尾空白后的请求配置
     */
    save() {
        const endpoint = this.#endpoint.value.trim();
        // 接口地址变更时先清空密钥输入框，避免旧密钥随新地址保存
        if (endpoint !== this.#keyEndpoint) {
            this.#keyEndpoint = endpoint;
            this.#key.value = "";
        }

        // 分开保存公共配置和临时密钥，避免密钥进入持久存储
        const model = this.#model.value.trim();
        const apiKey = this.#key.value.trim();
        localStorage.setItem(providerKey, JSON.stringify({ endpoint, model }));
        if (apiKey !== "") {
            sessionStorage.setItem(secretKey, JSON.stringify({ userId: this.#userId, endpoint, apiKey }));
        } else {
            sessionStorage.removeItem(secretKey);
        }
        return { endpoint, model, apiKey };
    }

    /**
     * 按表单顺序定位未填写或格式错误的字段
     * @returns {HTMLInputElement|undefined} 首个无效字段，全部有效时返回 undefined
     */
    firstInvalidField() {
        return [this.#endpoint, this.#model, this.#key].find(field => field.value.trim() === "" || !field.validity.valid);
    }

    /**
     * 格式化当前模型名称和接口主机名
     * @param {import("./agent-store.js").SessionSummary|null} session 当前会话摘要
     * @returns {string} 模型名称及可用的接口主机名
     */
    modelLabel(session) {
        // 已有轮次时读取会话绑定的配置，空会话使用表单当前值
        const bound = session != null && session.lastRound > 0;
        const name = bound ? session.model : this.#model.value.trim();
        const address = bound ? session.endpoint : this.#endpoint.value.trim();
        // 仅在地址可以解析时显示主机名，允许用户逐字输入接口地址
        const host = URL.canParse(address) ? new URL(address).host : "";
        const label = name == null || name === "" ? "请设置模型" : name;
        return host === "" ? label : `${label} · ${host}`;
    }
}