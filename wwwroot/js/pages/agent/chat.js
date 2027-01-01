/** @import { AgentApiOptions } from "./options.js" */
/** @import { AgentRoundPreview } from "./preview.js" */
/** @import { AgentProviderSettings } from "./provider-storage.js" */
/** @import { CompletedRound, ModelMessage, ToolExecution } from "./round.js" */

import { hasContentType, readProblemMessage } from "../../components/problem-details.js";
import { isValidRound } from "./round.js";

/** 当前账号缺少已保存模型配置的错误 */
export class SavedProviderMissingError extends Error { }

/**
 * @typedef {{useSavedProvider: true} | {useSavedProvider: false, provider: AgentProviderSettings}} AgentProviderOptions
 * 本轮对话的模型配置选项
 */

/**
 * 发送对话请求并从响应流中解析工具进度和完整问答
 * @param {AgentApiOptions} api 智能分析接口配置
 * @param {AgentProviderOptions} providerOptions 本次请求使用的模型配置
 * @param {ModelMessage[]} history 按原始顺序排列的历史消息
 * @param {string} userText 本轮提问原文
 * @param {AbortSignal} signal 本次请求的取消信号
 * @param {AgentRoundPreview} roundPreview 本轮的模型和工具进度
 * @returns {Promise<CompletedRound>} 已通过消息顺序和工具配对校验的完整轮次
 */
export async function requestRound(api, providerOptions, history, userText, signal, roundPreview) {
    // 向服务端发送请求，预期按 NDJSON 流式返回状态、工具调用和最终回答
    const response = await fetch(api.chatUrl, {
        method: "POST",
        credentials: "same-origin",
        headers: {
            Accept: "application/x-ndjson",
            "Content-Type": "application/json",
            RequestVerificationToken: api.requestVerificationToken
        },
        body: JSON.stringify({ ...providerOptions, history, text: userText }),
        signal
    });

    // 对话接口在开始事件流前用 409 表示当前账号没有已保存的模型配置
    // 模型服务返回的错误通过事件流传递，不影响当前配置模式
    if (providerOptions.useSavedProvider && response.status === 409 && hasContentType(response, "application/problem+json")) {
        throw new SavedProviderMissingError(await readProblemMessage(response, "当前账号没有已保存的模型配置，请核对接口地址和模型名称并填写 API Key。"));
    }

    // 检查响应状态和内容类型，确保是可解析的 NDJSON 流
    if (!response.ok || response.body == null || !hasContentType(response, "application/x-ndjson")) {
        throw new Error(await readProblemMessage(response, "请求失败，请检查登录状态和模型配置。"));
    }

    // 逐行解析 NDJSON，更新轮次预览并在完成时返回完整记录
    /** @type {ToolExecution[]} 按服务端执行顺序保存的工具记录 */
    const toolExecutions = [];
    let donePayload = null;
    for await (const line of readLines(response.body)) {
        // 拒绝结束事件之后的任何消息，包括重复的结束事件
        if (donePayload != null) {
            throw new Error("对话结束后收到了额外的消息。");
        }

        const { type, payload } = JSON.parse(line);
        switch (type) {
            case "status":
                roundPreview.showModelProgress(payload.text, payload.receivedAt);
                break;
            case "tool_started": {
                // 每次调用先记录工具名称，结果到达后补全同一条记录
                /** @type {ToolExecution} */
                const toolExecution = { toolCallId: payload.toolCallId, name: payload.name, success: null };
                toolExecutions.push(toolExecution);
                roundPreview.updateToolExecution(toolExecution, toolExecutions.length);
                break;
            }
            case "tool_finished": {
                // 将结果与最后一次尚未完成的调用配对，服务端按顺序逐个执行工具
                const toolExecution = toolExecutions.at(-1);
                if (toolExecution?.success !== null || toolExecution.toolCallId !== payload.toolCallId
                    || typeof payload.success !== "boolean") {
                    throw new Error("工具调用与查询结果不匹配。");
                }
                toolExecution.success = payload.success;
                toolExecution.summary = payload.summary;
                toolExecution.elapsedMs = payload.elapsedMs;
                roundPreview.updateToolExecution(toolExecution, toolExecutions.length);
                break;
            }
            case "done":
                // 暂存结束事件并继续读取到流末尾，以便检查多余消息
                donePayload = payload ?? {};
                break;
            case "error":
                throw new Error(typeof payload?.message === "string" && payload.message !== "" ? payload.message : "本轮分析失败。");
        }
    }

    // 使用服务端的完整消息和时间，保留下一轮需要的原始上下文
    const completedRound = {
        userText,
        toolExecutions,
        model: donePayload?.model,
        modelMessages: donePayload?.messages,
        receivedAt: donePayload?.receivedAt,
        completedAt: donePayload?.completedAt
    };
    if (!isValidRound(completedRound)) {
        throw new Error("未收到完整回答，请重试。");
    }
    return completedRound;
}

/**
 * 逐行解码 NDJSON，保留跨分块的字符和未结束的行
 * @param {NonNullable<Response["body"]>} body 对话接口的响应流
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