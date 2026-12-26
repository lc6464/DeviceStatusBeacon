/** @typedef {{endpoint: string, model: string, apiKey: string}} Provider 单次请求使用的模型配置 */

/** 模型接口及名称的本地存储键 */
const providerKey = "deviceStatusBeacon.agent.provider";
/** 当前标签页的密钥存储键 */
const secretKey = "deviceStatusBeacon.agent.apiKey";

/**
 * 读取浏览器中的 JSON 配置，无法解析时允许重新填写
 * @param {Storage} storage 浏览器存储区域
 * @param {string} name 配置键名
 */
function readStoredConfig(storage, name) {
    try {
        const value = storage.getItem(name);
        return value == null ? null : JSON.parse(value);
    } catch {
        return null;
    }
}

/** 管理本地模型配置和当前账号的临时密钥 */
export class AgentSettings {
    /** 当前登录用户的标识 */
    #userId;

    /**
     * 绑定当前登录用户的模型设置
     * @param {string} userId 当前用户 ID
     */
    constructor(userId) {
        this.#userId = userId;
    }

    /**
     * 读取模型配置和当前标签页的密钥
     * @returns {Provider} 模型配置及当前账号的密钥
     */
    load() {
        // 从本地配置恢复接口和模型，缺少配置时使用默认值
        const config = readStoredConfig(localStorage, providerKey);
        const endpoint = config?.endpoint ?? "https://api.deepseek.com";
        const model = config?.model ?? "deepseek-flash";

        // 仅恢复当前账号的密钥，切换账号后清除原有记录
        const secret = readStoredConfig(sessionStorage, secretKey);
        if (secret != null && secret.userId === this.#userId) {
            return { endpoint, model, apiKey: secret.apiKey };
        }
        sessionStorage.removeItem(secretKey);
        return { endpoint, model, apiKey: "" };
    }

    /**
     * 保存模型配置和当前标签页的密钥
     * @param {Provider} provider 用户输入的模型配置
     * @returns {Provider} 去除首尾空白后的配置
     */
    save(provider) {
        const endpoint = provider.endpoint.trim();
        const model = provider.model.trim();
        const apiKey = provider.apiKey.trim();

        // 分开保存公共配置和临时密钥，避免密钥进入持久存储
        localStorage.setItem(providerKey, JSON.stringify({ endpoint, model }));
        if (apiKey !== "") {
            sessionStorage.setItem(secretKey, JSON.stringify({ userId: this.#userId, apiKey }));
        } else {
            sessionStorage.removeItem(secretKey);
        }
        return { endpoint, model, apiKey };
    }
}