import { createButton, createElement, createTime } from "./dom.js";

/** 工具协议名对应的查询对象名称 */
const toolNames = {
    get_system_overview: "系统概览",
    list_devices: "设备列表",
    get_device_details: "设备详情",
    get_device_logs: "设备日志",
    get_log_details: "日志详情"
};

/**
 * 格式化工具开始执行时的进度提示
 * @param {string} name 协议中的工具名
 * @returns {string} 包含查询对象的提示文字
 */
export function formatToolProgress(name) {
    return `正在查询${toolNames[name] ?? "设备信息"}`;
}

/**
 * 创建消息容器并展示本地时间及回答所用的模型
 * @param {"user"|"assistant"} role 消息角色
 * @param {string} name 显示名称
 * @param {string|null} [dateTime] 用户问题接收时间或回答完成时间
 * @param {string} [model] 本轮请求指定的模型名称
 * @returns {HTMLElement} 带有消息头的容器
 */
function createMessageContainer(role, name, dateTime, model) {
    const container = createElement("article", { className: `agent-message agent-message--${role}` });
    const header = createElement("header", { text: name });
    if (dateTime != null && dateTime !== "") {
        header.append(createTime(dateTime, "compact"));
    }
    // 在完整回答的完成时间旁展示本轮模型
    if (model != null) {
        header.append(createElement("small", { text: model }));
    }
    container.append(header);
    return container;
}

/**
 * 创建工具调用摘要和执行明细，回答完成后默认折叠
 * @param {import("./agent-round.js").ToolExecution[]} executions 按调用顺序排列的单次工具执行记录
 * @param {boolean} isPending 是否仍在等待本轮回答
 * @returns {HTMLDetailsElement} 可展开的工具调用记录
 */
function createToolDetails(executions, isPending) {
    const details = createElement("details", {
        className: "agent-tools",
        attributes: { open: isPending }
    });
    // 只统计明确失败的调用，等待结果的记录仍显示为查询中
    const failureCount = executions.filter(execution => execution.success === false).length;
    const summary = `工具调用 · 共 ${executions.length} 次${failureCount > 0 ? `，${failureCount} 次失败` : ""}`;
    details.append(createElement("summary", { text: summary }));
    for (const execution of executions) {
        const row = createElement("div", { className: "agent-tool-execution" });
        const label = execution.success === null ? "查询中" : execution.success ? "完成" : "失败";
        row.classList.toggle("agent-tool-execution--failed", execution.success === false);
        row.append(createElement("strong", { text: toolNames[execution.name] ?? execution.name }),
            createElement("span", { text: execution.summary == null || execution.summary === "" ? label : execution.summary }),
            createElement("small", { text: execution.success === null ? "" : `${execution.elapsedMs} ms` }));
        details.append(row);
    }
    return details;
}

/**
 * 创建展示请求进度或完整回答的轮次元素
 * @param {import("./agent-round.js").RoundPreview | import("./agent-round.js").CompletedRound} round
 * @param {HTMLButtonElement[]} [controls] 回答下方的可用操作
 * @returns {HTMLDivElement} 包含问题和回答的轮次容器
 */
export function createRoundElement(round, controls = []) {
    // 将用户问题和助手回答放入同一个轮次容器
    const roundElement = createElement("div", { className: "agent-round" });
    const user = createMessageContainer("user", "你", round.receivedAt);
    user.append(createElement("div", { className: "agent-message__text", text: round.userText }));
    // 根据完成时间区分预览和完整回答，预览期间展开工具记录
    const isCompleted = "completedAt" in round;
    const assistant = isCompleted
        ? createMessageContainer("assistant", "智能助手", round.completedAt, round.model)
        : createMessageContainer("assistant", "智能助手");
    if (round.toolExecutions.length > 0) {
        assistant.append(createToolDetails(round.toolExecutions, !isCompleted));
    }
    // 仅将最后一条助手消息作为回答正文，保留中间消息供后续请求使用
    if (isCompleted) {
        assistant.append(createElement("div", { className: "agent-message__text", text: round.modelMessages.at(-1).content }));
    } else {
        assistant.append(createElement("div", { className: "agent-progress", text: "正在分析" }));
    }
    if (controls.length > 0) {
        const actions = createElement("footer");
        actions.append(...controls);
        assistant.append(actions);
    }
    roundElement.append(user, assistant);
    return roundElement;
}

/**
 * 获取列表、标题栏和删除提示共用的会话标题
 * @param {import("./agent-store.js").SessionSummary} summary 会话摘要
 * @returns {string} 会话标题或空会话的默认名称
 */
export function getSessionTitle(summary) {
    return summary.title === "" ? "新会话" : summary.title;
}

/**
 * 刷新会话列表并保持当前选中项可见
 * @param {HTMLElement} list 列表容器
 * @param {import("./agent-store.js").SessionSummary[]} sessions 已排序的会话摘要
 * @param {string|undefined} active 当前会话 ID
 * @param {(id: string) => void} select 选中会话时执行的操作
 */
export function renderSessions(list, sessions, active, select) {
    list.replaceChildren();
    for (const summary of sessions) {
        const title = getSessionTitle(summary);
        list.append(createButton({
            className: "agent-session",
            attributes: { title, "aria-current": String(active === summary.id) },
            children: [
                createElement("span", { className: "agent-session__title", text: title }),
                createElement("span", { className: "agent-session__meta", text: `${summary.lastRound} 轮` })
            ]
        }, () => select(summary.id)));
    }
    // 重新生成列表后滚动到当前会话，避免选中项落在可视区域下方
    const selected = /** @type {HTMLElement} */ (list.querySelector('[aria-current="true"]'));
    if (selected != null) {
        list.scrollTop = Math.max(0, selected.offsetTop - list.clientHeight + selected.offsetHeight);
    }
}

/**
 * 展示会话记录，缺失轮次以占位提示保留原位置
 * @param {HTMLElement} chat 对话容器
 * @param {(import("./agent-round.js").StoredRound|null)[]} rounds 会话的全部轮次
 * @param {boolean} canEdit 是否允许修改末轮
 * @param {object} actions 页面提供的交互操作
 * @param {(question: string) => void} actions.suggest 填入示例问题
 * @param {(number: number) => void} actions.fork 从指定轮次分叉
 * @param {(text: string) => void} actions.edit 编辑末轮提问
 * @param {() => void} actions.remove 删除末轮
 */
export function renderHistory(chat, rounds, canEdit, { suggest, fork, edit, remove }) {
    chat.replaceChildren();
    if (rounds.length === 0) {
        const empty = createElement("div", { className: "agent-empty" });
        empty.append(createElement("h3", { text: "想了解哪些设备？" }),
            createElement("p", { className: "subtext", text: "选择一个问题开始，或在下方直接提问。" }));
        for (const question of ["最近有哪些设备上报了状态？", "汇总设备的启用和近期活跃情况。", "查看最近上报的设备及其日志。"]) {
            empty.append(createButton({ text: question, className: "agent-suggestion" }, () => suggest(question)));
        }
        chat.append(empty);
        return;
    }

    // 逐轮显示历史记录，遇到首个缺口后停止提供分叉操作
    // 后续完好的轮次仍可查看，但不能单独构成完整的历史前缀
    let intact = true;
    for (const [index, round] of rounds.entries()) {
        if (round == null) {
            intact = false;
            chat.append(createElement("div", { className: "agent-notice", text: `第 ${index + 1} 轮缺失或损坏，无法显示。` }));
            continue;
        }

        const buttons = [];
        if (intact) {
            buttons.push(createButton({
                text: "从此处分叉",
                className: "agent-action",
                attributes: { "data-action": "fork" }
            }, () => fork(round.number)));
        }
        // 仅在可编辑会话的末轮显示编辑和删除按钮
        if (canEdit && index === rounds.length - 1) {
            buttons.push(createButton({ text: "编辑问题", className: "agent-action" }, () => edit(round.userText)));
            buttons.push(createButton({ text: "删除本轮", className: "agent-action agent-delete" }, remove));
        }
        chat.append(createRoundElement(round, buttons));
    }
    // 长回答从开头展示，短回答与对应的用户问题一起留在视野内
    const answer = /** @type {HTMLElement} */ (chat.lastElementChild?.querySelector(".agent-message--assistant"));
    chat.scrollTop = answer?.offsetTop ?? chat.scrollHeight;
}