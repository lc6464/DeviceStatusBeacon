import { hasContentType, readProblemMessage } from "./problem-details.js";
import { validRound } from "./agent-store.js";

const maxHistoryMessages = 1480;
const maxHistoryCharacters = 2000000;
const timeFormatter = new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
});
const toolNames = {
    get_system_overview: "系统概览",
    list_devices: "设备列表",
    get_device_details: "设备详情",
    get_device_logs: "设备日志",
    get_log_details: "日志详情"
};

// 保持历史前缀完整，超限时由用户选择新建会话或从较早的回答分叉
export function getHistory(rounds) {
    const history = [];
    let characters = 0;
    for (const round of rounds) {
        const messages = round.modelMessages;
        // 服务端只统计每条消息的 JSON 长度，排除外层数组的括号和逗号
        characters += JSON.stringify(messages).length - messages.length - 1;
        if (history.length + messages.length > maxHistoryMessages || characters > maxHistoryCharacters) {
            throw new Error("历史过长，未发送问题。请新建会话或从较早的回答分叉。");
        }
        history.push(...messages);
    }
    return history;
}

export async function requestRound(root, provider, history, round, signal, onProgress) {
    const response = await fetch(root.dataset.agentApiUrl, {
        method: "POST",
        credentials: "same-origin",
        headers: {
            Accept: "application/x-ndjson",
            "Content-Type": "application/json",
            RequestVerificationToken: root.dataset.requestVerificationToken
        },
        body: JSON.stringify({ provider, history, text: round.userText }),
        signal
    });
    if (!response.ok || !response.body || !hasContentType(response, "application/x-ndjson")) {
        throw new Error(await readProblemMessage(response, "请求失败，请检查登录状态和模型配置。"));
    }

    // 按行解析事件，保留跨网络分块的字符和未完成的行
    const stream = response.body.pipeThrough(new TextDecoderStream("utf-8", { fatal: true }));
    let buffer = "";
    let result = null;
    for await (const chunk of stream) {
        const lines = chunk.split("\n");
        lines[0] = buffer + lines[0];
        buffer = lines.pop();
        for (const line of lines) {
            if (!line.trim()) {
                continue;
            }
            if (result) {
                throw new Error("对话结束后收到了额外的消息。");
            }

            const { type, payload } = JSON.parse(line);
            switch (type) {
                case "status":
                    round.receivedAt ??= payload.receivedAt;
                    onProgress(payload.text);
                    break;
                case "tool_started":
                    round.toolSteps.push({ toolCallId: payload.toolCallId, name: payload.name, success: null });
                    onProgress(`正在查询${toolNames[payload.name] ?? "设备信息"}…`);
                    break;
                case "tool_finished": {
                    // 同一 ID 可在不同批次复用，只填写尚未完成的调用
                    const step = round.toolSteps.findLast(item => item.toolCallId === payload.toolCallId && item.success === null);
                    if (!step || typeof payload.success !== "boolean") {
                        throw new Error("工具调用与查询结果不匹配。");
                    }
                    step.success = payload.success;
                    step.summary = payload.summary;
                    step.elapsedMs = payload.elapsedMs;
                    onProgress();
                    break;
                }
                case "done":
                    result = payload ?? {};
                    break;
                case "error":
                    throw new Error(payload?.message || "本轮分析失败。");
            }
        }
    }

    // 只有完整的结束事件可以提交，保留原始消息供后续追问使用
    round.modelMessages = result?.messages;
    round.receivedAt = result?.receivedAt;
    round.completedAt = result?.completedAt;
    if (buffer.trim() || !validRound(round)) {
        throw new Error("未收到完整回答，请重试。");
    }
}

// 外部模型和设备返回的内容一律作为纯文本显示
export function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) {
        node.textContent = text;
    }
    return node;
}

export function action(label, handler, className = "agent-action") {
    const button = element("button", className, label);
    button.type = "button";
    button.addEventListener("click", handler);
    return button;
}

function message(role, name, timestamp) {
    const node = element("article", `agent-message agent-message--${role}`);
    const meta = element("div", "agent-message__meta", name);
    if (timestamp) {
        const time = element("time", "", timeFormatter.format(new Date(timestamp)));
        time.dateTime = timestamp;
        time.title = new Date(timestamp).toLocaleString();
        meta.append(time);
    }
    node.append(meta);
    return node;
}

// 折叠已完成的查询，保留每次调用的结果摘要和用时
function toolSummary(steps, pending) {
    const details = element("details", "agent-tools");
    const failures = steps.filter(step => step.success === false).length;
    details.open = pending;
    details.append(element("summary", "", `工具调用 · ${steps.length} 次${failures ? `，${failures} 次失败` : ""}`));
    for (const step of steps) {
        const row = element("div", "agent-step");
        const label = step.success === null ? "查询中" : step.success ? "完成" : "失败";
        row.dataset.result = label;
        row.append(element("strong", "", toolNames[step.name] ?? step.name),
            element("span", "", step.summary || label),
            element("small", "", step.success === null ? "…" : `${step.elapsedMs} ms`));
        details.append(row);
    }
    return details;
}

export function renderRound(round, controls = []) {
    const pair = element("div", "agent-round");
    const user = message("user", "你", round.receivedAt);
    user.append(element("div", "agent-message__text", round.userText));
    const assistant = message("assistant", "智能助手", round.completedAt);
    if (round.toolSteps.length) {
        assistant.append(toolSummary(round.toolSteps, !round.completedAt));
    }
    if (round.completedAt) {
        assistant.append(element("div", "agent-message__text", round.modelMessages.at(-1).content));
    } else {
        assistant.append(element("div", "agent-progress", "正在分析…"));
    }
    if (controls.length) {
        const actions = element("div", "agent-actions");
        actions.append(...controls);
        assistant.append(actions);
    }
    pair.append(user, assistant);
    return pair;
}