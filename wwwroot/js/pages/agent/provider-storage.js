import { hasContentType, readProblemMessage } from "../../components/problem-details.js";
import { api, storageKeys } from "./options.js";

/** @typedef {{endpoint: string, model: string}} AgentProviderInfo 账号中保存的接口地址和模型名称 */
/** @typedef {AgentProviderInfo & {apiKey: string}} AgentProviderSettings 手动填写的完整模型配置 */

/**
 * 读取当前标签页保存的整组配置
 * @returns {AgentProviderSettings|null} 手动填写的配置，未保存或内容无效时返回 null
 */
export function loadTemporarySettings() {
    try {
        const value = sessionStorage.getItem(storageKeys.providerSettings);
        if (value == null) {
            return null;
        }
        const settings = JSON.parse(value);
        return typeof settings?.endpoint === "string" && typeof settings.model === "string" && typeof settings.apiKey === "string"
            ? settings : null;
    } catch {
        return null;
    }
}

/**
 * 暂存手动填写的模型配置，输入全部清空时移除暂存记录
 * @param {AgentProviderSettings} settings 手动填写的模型配置
 * @returns {boolean} 是否已暂存或清除配置
 */
export function saveTemporarySettings(settings) {
    if (settings.endpoint === "" && settings.model === "" && settings.apiKey === "") {
        return clearTemporarySettings();
    }
    try {
        sessionStorage.setItem(storageKeys.providerSettings, JSON.stringify(settings));
        return true;
    } catch {
        return false;
    }
}

/**
 * 清除当前标签页暂存的模型配置
 * @returns {boolean} 是否已清除暂存配置
 */
export function clearTemporarySettings() {
    try {
        sessionStorage.removeItem(storageKeys.providerSettings);
        return true;
    } catch {
        return false;
    }
}

/**
 * 重新读取当前账号保存的配置
 * @returns {Promise<AgentProviderInfo>} 账号保存的接口地址和模型名称
 */
export async function getSavedInfo() {
    const response = await fetch(api.providerUrl);
    return readProviderInfo(response);
}

/**
 * 将手动填写的配置保存到当前账号
 * @param {AgentProviderSettings} settings 手动填写的配置
 * @returns {Promise<AgentProviderInfo>} 保存后的接口地址和模型名称
 */
export async function saveSettings(settings) {
    const response = await fetch(api.providerUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/json", RequestVerificationToken: api.requestVerificationToken },
        body: JSON.stringify(settings)
    });
    return readProviderInfo(response);
}

/**
 * 删除当前账号保存的模型配置
 * @returns {Promise<void>} 配置已删除或不存在时完成
 */
export async function deleteSettings() {
    const response = await fetch(api.providerUrl, {
        method: "DELETE",
        headers: { RequestVerificationToken: api.requestVerificationToken }
    });
    if (response.status !== 204) {
        throw new Error(await readProblemMessage(response, "删除模型配置失败，请稍后重试。"));
    }
}

/**
 * 解析读取或保存配置后返回的公开字段
 * @param {Response} response 模型配置响应
 * @returns {Promise<AgentProviderInfo>} 服务端确认的配置
 */
async function readProviderInfo(response) {
    if (!response.ok || !hasContentType(response, "application/json")) {
        throw new Error(await readProblemMessage(response, "模型配置操作失败，请稍后重试。"));
    }
    return response.json();
}