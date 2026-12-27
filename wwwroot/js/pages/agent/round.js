/**
 * @typedef {object} ModelToolCall 模型发起的单次函数调用
 * @property {string} id 当前批次内的调用 ID
 * @property {"function"} type 调用类型
 * @property {{name: string, arguments: string}} function 工具协议名及 JSON 格式的参数文本
 */

/**
 * @typedef {object} ModelMessage 历史校验和展示使用的模型消息字段
 * @property {"user"|"assistant"|"tool"} role 消息角色
 * @property {string|null} [content] 消息正文，发起工具调用时可为空
 * @property {ModelToolCall[]|null} [tool_calls] 助手本批发起的工具调用
 * @property {string} [tool_call_id] 工具结果对应的调用 ID
 */

/**
 * @typedef {object} ToolExecution 单次工具调用的执行记录
 * @property {string} toolCallId 当前批次内的调用 ID
 * @property {string} name 工具协议名
 * @property {boolean|null} success null 表示尚未收到结果
 * @property {string} [summary] 执行结果摘要
 * @property {number} [elapsedMs] 调用耗时，单位为毫秒
 */

/**
 * @typedef {object} CompletedRound 已收到完整回答的轮次
 * @property {string} userText 用户问题原文
 * @property {ToolExecution[]} toolExecutions 按执行顺序排列的全部工具调用记录
 * @property {string} receivedAt 服务端收到问题的时间
 * @property {string} completedAt 服务端完成回答的时间
 * @property {string} model 本轮请求指定的模型名称
 * @property {ModelMessage[]} modelMessages 包含工具调用和结果的完整模型消息
 */
/** @typedef {CompletedRound & {sessionId: string, roundNumber: number}} StoredRound 已保存的轮次 */

/** @typedef {{roundNumber: number, userText: string|null}} DamagedRound 损坏轮次的序号及可供复制的提问原文 */
/** @typedef {StoredRound | DamagedRound} LoadedRound 从本地读取的完整轮次或损坏记录 */

/** @typedef {{maxHistoryMessages: number, maxHistoryCharacters: number}} HistoryLimits 服务端接受的历史消息上限 */

/**
 * 判断轮次序号是否为有效的安全整数
 * @param {number} number 待检查的轮次序号
 * @param {number} [min] 最小序号，默认为 1，校验摘要时允许为 0
 * @returns {boolean} 序号是否有效
 */
export function isValidRoundNumber(number, min = 1) {
    return Number.isSafeInteger(number) && number >= min;
}

/**
 * 按轮次构建本次请求的完整历史消息并校验容量限制
 * @param {LoadedRound[]} loadedRounds 按序号排列的实际记录，编辑重发时排除原末轮
 * @param {HistoryLimits} limits 页面加载时取得的请求限制
 * @returns {ModelMessage[]} 保留原始顺序和模型扩展字段的消息
 * @throws {Error} 历史不连续、轮次损坏或完整历史超过消息条数或 JSON 字符数上限
 */
export function getHistory(loadedRounds, limits) {
    // 按轮次保留完整的原始消息，超限时终止构造，避免截断历史前缀
    const history = [];
    let historyCharacterCount = 0;
    for (const [index, round] of loadedRounds.entries()) {
        // 只发送从首轮开始的连续完整记录，不能跳过缺失或损坏的轮次
        if (round.roundNumber !== index + 1 || !("modelMessages" in round)) {
            throw new Error("会话历史不完整，无法发送问题。");
        }
        const messages = round.modelMessages;
        // 从数组的 JSON 长度中扣除两个方括号和消息之间的逗号
        // 服务端按各条消息的 JSON 长度之和检查历史上限
        historyCharacterCount += JSON.stringify(messages).length - messages.length - 1;
        if (history.length + messages.length > limits.maxHistoryMessages) {
            throw new Error(`历史消息至少有 ${history.length + messages.length} 条，超过了 ${limits.maxHistoryMessages} 条的上限。`);
        }
        if (historyCharacterCount > limits.maxHistoryCharacters) {
            throw new Error(`历史消息序列化后至少有 ${historyCharacterCount} 个字符，超过了 ${limits.maxHistoryCharacters} 个字符的上限。`);
        }
        history.push(...messages);
    }
    return history;
}

/**
 * 校验一轮问答的消息顺序、时间及工具调用配对
 * 网络响应和本地记录共用此校验，尚未保存的回答不需要会话 ID 和轮次序号。
 * @param {Partial<CompletedRound>|null|undefined} round 待检查的轮次
 * @returns {boolean} 是否有完整的问答及与工具结果匹配的进度记录
 */
export function isValidRound(round) {
    // 先检查模型名称、首条用户消息、展示原文、服务端时间和工具执行记录的基本结构
    const messages = round?.modelMessages;
    if (!Array.isArray(messages) || messages.length < 2 || messages[0]?.role !== "user"
        || !hasText(messages[0].content) || !hasText(round.userText) || !hasText(round.model)
        || !Number.isFinite(Date.parse(round.receivedAt)) || !Number.isFinite(Date.parse(round.completedAt))
        || !Array.isArray(round.toolExecutions)) {
        return false;
    }

    // 跨批次累计已核对的工具执行次数，每次调用对应一条执行记录
    let toolExecutionCount = 0;
    for (let i = 1; i < messages.length; i++) {
        // 检查用户消息或本批工具结果之后的助手消息，确认下一批调用或最终回答的起点
        const assistantMessage = messages[i];
        if (assistantMessage?.role !== "assistant") {
            return false;
        }

        // 获取助手消息中的工具调用
        const toolCalls = assistantMessage.tool_calls ?? [];
        if (!Array.isArray(toolCalls)) {
            return false;
        }

        // 将未请求工具的助手消息视为最终回答，后面不能再有消息或未匹配的工具调用记录
        if (toolCalls.length === 0) {
            return i === messages.length - 1 && hasText(assistantMessage.content) && toolExecutionCount === round.toolExecutions.length;
        }

        // 为当前批次记录尚未收到结果的工具调用 ID
        const pendingToolCallIds = new Set();

        // 逐次核对执行记录，允许不同批次复用调用 ID
        for (const toolCall of toolCalls) {
            const toolExecution = round.toolExecutions[toolExecutionCount++];
            if (!hasText(toolCall?.id) || pendingToolCallIds.has(toolCall.id) || toolCall.type !== "function"
                || !hasText(toolCall.function?.name) || typeof toolCall.function.arguments !== "string"
                || toolExecution?.toolCallId !== toolCall.id || typeof toolExecution.success !== "boolean") {
                return false;
            }
            pendingToolCallIds.add(toolCall.id);
        }

        // 逐条匹配工具结果并从本批待处理集合中移除相应 ID
        // 工具结果可以乱序返回，但下一条助手消息前必须全部配对
        while (pendingToolCallIds.size > 0) {
            const toolMessage = messages[++i];
            if (toolMessage?.role !== "tool" || !hasText(toolMessage.content) || !pendingToolCallIds.delete(toolMessage.tool_call_id)) {
                return false;
            }
        }
    }

    // 拒绝以工具结果结束且缺少最终回答的轮次
    return false;
}

/**
 * 判断消息字段是否为非空白字符串
 * @param {unknown} value 待检查的字段值
 * @returns {value is string} 是否包含非空白文本
 */
export function hasText(value) {
    return typeof value === "string" && value.trim().length > 0;
}