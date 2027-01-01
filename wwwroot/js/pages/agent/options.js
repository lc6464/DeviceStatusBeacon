/** @import { AgentProviderInfo } from "./provider-storage.js" */
/** @import { HistoryLimits } from "./round.js" */

/**
 * @typedef {object} AgentApiOptions 智能分析接口配置
 * @property {string} providerUrl 模型配置管理接口地址
 * @property {string} chatUrl 对话接口地址
 * @property {string} requestVerificationToken 请求防伪令牌
 */

/**
 * @typedef {object} AgentOptions 智能分析页面配置
 * @property {string} applicationPath 应用根路径
 * @property {string} userId 当前用户 ID
 * @property {AgentProviderInfo|null} savedProvider 当前账号保存的接口地址和模型名称
 * @property {AgentApiOptions} api 智能分析接口配置
 * @property {number} maxRounds 单个会话的轮次上限
 * @property {HistoryLimits} historyLimits 完整历史的消息条数和字符数限制
 * @property {Record<string, string>} toolDisplayNames 工具协议名与页面显示名称的映射
 */

/** @type {AgentOptions} */
const { applicationPath, userId, savedProvider, api, maxRounds, historyLimits, toolDisplayNames } =
    JSON.parse(document.getElementById("agent-options").textContent);

/**
 * @typedef {object} AgentStorageKeys 当前应用的 Agent 存储键
 * @property {string} providerSettings 当前账号在本标签页的模型配置暂存键
 * @property {string} activeSessionId 当前标签页选中的会话 ID 存储键
 * @property {string} sessions 会话数据库名称
 */

/**
 * 创建当前应用的 Agent 存储键
 * @param {string} applicationPath 应用根路径
 * @param {string} userId 当前用户 ID
 * @returns {AgentStorageKeys} 当前应用的存储键
 */
function createStorageKeys(applicationPath, userId) {
    // 移除应用路径开头的斜杠，根路径直接省略路径段
    const path = applicationPath.slice(1);
    const prefix = path === "" ? "deviceStatusBeacon:agent." : `deviceStatusBeacon:${path}:agent.`;
    return {
        providerSettings: `${prefix}providerSettings:${userId}`,
        activeSessionId: `${prefix}activeSessionId`,
        sessions: `${prefix}sessions`
    };
}

/** 当前应用的 Agent 存储键 */
export const storageKeys = createStorageKeys(applicationPath, userId);
export { api, historyLimits, maxRounds, savedProvider, toolDisplayNames };