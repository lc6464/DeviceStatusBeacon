import { hasContentType, readProblemMessage } from "./problem-details.js";
import { isValidRound } from "./agent-round.js";

/**
 * 发送对话请求并从响应流中解析工具进度和完整问答
 * @param {{agentApiUrl: string, requestVerificationToken: string}} api 对话接口地址和防伪令牌
 * @param {import("./agent-settings.js").Provider} provider 本次请求使用的模型配置
 * @param {object[]} history 按原始顺序排列的历史消息
 * @param {import("./agent-round.js").RoundPreview} round 包含用户提问并随响应更新的轮次预览
 * @param {AbortSignal} signal 本次请求的取消信号
 * @param {(text?: string, toolName?: string) => void} onProgress 更新状态或工具进度，无参数时只刷新预览
 * @returns {Promise<import("./agent-round.js").CompletedRound>} 已通过消息顺序和工具配对校验的完整轮次
 */
export async function requestRound(api, provider, history, round, signal, onProgress) {
    // 向服务端发送请求，预期按 NDJSON 流式返回状态、工具调用和最终回答
    const response = await fetch(api.agentApiUrl, {
        method: "POST",
        credentials: "same-origin",
        headers: {
            Accept: "application/x-ndjson",
            "Content-Type": "application/json",
            RequestVerificationToken: api.requestVerificationToken
        },
        body: JSON.stringify({ provider, history, text: round.userText }),
        signal
    });

    // 检查响应状态和内容类型，确保是可解析的 NDJSON 流
    if (!response.ok || response.body == null || !hasContentType(response, "application/x-ndjson")) {
        throw new Error(await readProblemMessage(response, "请求失败，请检查登录状态和模型配置。"));
    }

    // 逐行解析 NDJSON，更新轮次预览并在完成时返回完整记录
    let result = null;
    for await (const line of readLines(response.body)) {
        // result 只会在收到 done 事件后被赋值，之后的任何消息都是异常情况，包括重复的 done
        if (result != null) {
            throw new Error("对话结束后收到了额外的消息。");
        }

        const { type, payload } = JSON.parse(line);
        switch (type) {
            case "status":
                // 只在首次收到接收时间时填写，后续状态更新沿用该时间
                round.receivedAt ??= payload.receivedAt;
                onProgress(payload.text);
                break;
            case "tool_started":
                // 按调用顺序追加执行记录，用 null 标记尚未收到结果
                round.toolExecutions.push({ toolCallId: payload.toolCallId, name: payload.name, success: null });
                onProgress(undefined, payload.name);
                break;
            case "tool_finished": {
                // 从后向前查找同一 ID 下尚未完成的调用
                // 不同批次可能复用调用 ID，已完成的记录必须保留
                const execution = round.toolExecutions.findLast(item => item.toolCallId === payload.toolCallId && item.success === null);
                if (execution == null || typeof payload.success !== "boolean") {
                    throw new Error("工具调用与查询结果不匹配。");
                }
                execution.success = payload.success;
                execution.summary = payload.summary;
                execution.elapsedMs = payload.elapsedMs;
                onProgress();
                break;
            }
            case "done":
                // 暂存结束事件并继续读取到流末尾，以便检查多余消息
                result = payload ?? {};
                break;
            case "error":
                throw new Error(typeof payload?.message === "string" && payload.message !== "" ? payload.message : "本轮分析失败。");
        }
    }

    // 使用服务端的完整消息和时间，保留下一轮需要的原始上下文
    const completed = {
        ...round,
        model: provider.model, // 记录本次请求指定的模型名称
        modelMessages: result?.messages,
        receivedAt: result?.receivedAt,
        completedAt: result?.completedAt
    };
    if (!isValidRound(completed)) {
        throw new Error("未收到完整回答，请重试。");
    }
    return completed;
}

/**
 * 逐行解码 NDJSON，保留跨分块的字符和未结束的行
 * @param {ReadableStream<Uint8Array>} body 对话接口的响应流
 * @returns {AsyncGenerator<string>} 已去除换行符的非空事件行
 * @throws {Error} 响应含无效的 UTF-8 字节或末行未结束
 */
async function* readLines(body) {
    const stream = body.pipeThrough(new TextDecoderStream("utf-8", { fatal: true }));
    let buffer = "";
    for await (const chunk of stream) {
        // 只在新到达的片段内查找换行，避免反复扫描较长的结束事件
        const lines = chunk.split("\n");
        // 将上一块未结束的内容接到首行，保留末段等待下一块
        lines[0] = buffer + lines[0];
        buffer = lines.pop();
        for (const line of lines) {
            if (line.trim() !== "") {
                yield line;
            }
        }
    }

    // 拒绝流末尾缺少换行符的非空事件，避免接受截断的结果
    if (buffer.trim() !== "") {
        throw new Error("未收到完整回答，请重试。");
    }
}