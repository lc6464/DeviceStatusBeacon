/** @import { AgentApiOptions } from "./chat.js" */
/** @import { HistoryLimits } from "./round.js" */

/**
 * @typedef {object} AgentOptions 智能分析页面配置
 * @property {string} applicationPath 应用根路径
 * @property {string} userId 当前用户 ID
 * @property {AgentApiOptions} api 对话接口配置
 * @property {number} maxRounds 单个会话的轮次上限
 * @property {HistoryLimits} historyLimits 完整历史的消息条数和字符数限制
 * @property {Record<string, string>} toolDisplayNames 工具协议名与页面显示名称的映射
 */

/** @type {AgentOptions} */
export const { applicationPath, userId, api, maxRounds, historyLimits, toolDisplayNames } =
    JSON.parse(document.getElementById("agent-options").textContent);