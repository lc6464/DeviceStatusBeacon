/** @typedef {{endpoint: string, model: string, apiKey: string}} Provider 单次请求使用的模型配置 */

/** 模型接口及名称的本地存储键 */
const providerKey = "deviceStatusBeacon.agent.provider";
/** 当前标签页的密钥存储键 */
const secretKey = "deviceStatusBeacon.agent.apiKey";

/**
 * 读取并解析浏览器中保存的 JSON 配置
 * @param {Storage} storage 浏览器存储区域
 * @param {string} name 配置键名
 * @returns {Record<string, string>|null} 保存的配置字段，缺失或读取失败时返回 null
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
     * 保存接口地址和模型名称
     * @param {string} endpoint 接口地址
     * @param {string} model 模型名称
     */
    saveProvider(endpoint, model) {
        localStorage.setItem(providerKey, JSON.stringify({ endpoint, model }));
    }

    /**
     * 保存当前账号的临时密钥，留空时移除
     * @param {string} apiKey 模型服务密钥
     */
    saveApiKey(apiKey) {
        if (apiKey === "") {
            sessionStorage.removeItem(secretKey);
        } else {
            sessionStorage.setItem(secretKey, JSON.stringify({ userId: this.#userId, apiKey }));
        }
    }
}