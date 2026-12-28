/** @import { AgentStorageKeys } from "./options.js" */

/** @typedef {{endpoint: string, model: string, apiKey: string}} Provider 单次请求使用的模型配置 */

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
export class AgentProviderStorage {
    /** 当前登录用户的标识 */
    #userId;
    /** 当前应用的存储键 */
    #storageKeys;

    /**
     * 绑定当前登录用户的模型设置
     * @param {string} userId 当前用户 ID
     * @param {AgentStorageKeys} storageKeys 当前应用的存储键
     */
    constructor(userId, storageKeys) {
        this.#userId = userId;
        this.#storageKeys = storageKeys;
    }

    /**
     * 读取模型配置和当前标签页的密钥
     * @returns {Provider} 模型配置及当前账号的密钥
     */
    load() {
        // 从本地配置恢复接口和模型，缺少配置时使用默认值
        const config = readStoredConfig(localStorage, this.#storageKeys.provider);
        const endpoint = config?.endpoint ?? "https://api.deepseek.com";
        const model = config?.model ?? "deepseek-flash";

        // 仅恢复当前账号的密钥，切换账号后清除原有记录
        const secret = readStoredConfig(sessionStorage, this.#storageKeys.apiKey);
        if (secret != null && secret.userId === this.#userId) {
            return { endpoint, model, apiKey: secret.apiKey };
        }
        sessionStorage.removeItem(this.#storageKeys.apiKey);
        return { endpoint, model, apiKey: "" };
    }

    /**
     * 保存接口地址和模型名称
     * @param {string} endpoint 接口地址
     * @param {string} model 模型名称
     */
    saveProvider(endpoint, model) {
        // 两项都清空时删除配置，下次加载恢复默认值
        if (endpoint === "" && model === "") {
            localStorage.removeItem(this.#storageKeys.provider);
            return;
        }
        localStorage.setItem(this.#storageKeys.provider, JSON.stringify({ endpoint, model }));
    }

    /**
     * 保存当前账号的临时密钥，留空时移除
     * @param {string} apiKey 模型服务密钥
     */
    saveApiKey(apiKey) {
        if (apiKey === "") {
            sessionStorage.removeItem(this.#storageKeys.apiKey);
        } else {
            sessionStorage.setItem(this.#storageKeys.apiKey, JSON.stringify({ userId: this.#userId, apiKey }));
        }
    }
}