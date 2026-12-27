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
 * @param {string} toolName 协议中的工具名
 * @returns {string} 包含查询对象的提示文字
 */
export function formatToolProgress(toolName) {
    return `正在查询${toolNames[toolName] ?? "设备信息"}`;
}

/**
 * 创建消息容器并展示本地时间及回答所用的模型
 * @param {"user"|"assistant"} role 消息角色
 * @param {string} displayName 显示名称
 * @param {string|null} [dateTime] 用户问题接收时间或回答完成时间
 * @param {string} [modelName] 本轮请求指定的模型名称
 * @returns {HTMLElement} 带有消息头的容器
 */
function createMessageContainer(role, displayName, dateTime, modelName) {
    const container = createElement("article", { className: `agent-message agent-message--${role}` });
    const header = createElement("header", { text: displayName });
    if (dateTime != null && dateTime !== "") {
        header.append(createTime(dateTime, "compact"));
    }
    // 在完整回答的完成时间旁展示本轮模型
    if (modelName != null) {
        header.append(createElement("small", { text: modelName }));
    }
    container.append(header);
    return container;
}

/**
 * 创建工具调用摘要和执行明细，回答完成后默认折叠
 * @param {import("./agent-round.js").ToolExecution[]} toolExecutions 按调用顺序排列的单次工具执行记录
 * @param {boolean} isRoundPending 是否仍在等待本轮回答
 * @returns {HTMLDetailsElement} 可展开的工具调用记录
 */
function createToolDetails(toolExecutions, isRoundPending) {
    const details = createElement("details", {
        className: "agent-tools",
        attributes: { open: isRoundPending }
    });
    // 只统计明确失败的调用，等待结果的记录仍显示为查询中
    const failureCount = toolExecutions.filter(execution => execution.success === false).length;
    const summaryText = `工具调用 · 共 ${toolExecutions.length} 次${failureCount > 0 ? `，${failureCount} 次失败` : ""}`;
    details.append(createElement("summary", { text: summaryText }));
    for (const execution of toolExecutions) {
        const row = createElement("div");
        const statusText = execution.success === null ? "查询中" : execution.success ? "完成" : "失败";
        row.classList.toggle("agent-error", execution.success === false);
        row.append(createElement("strong", { text: toolNames[execution.name] ?? execution.name }),
            createElement("span", { text: execution.summary == null || execution.summary === "" ? statusText : execution.summary }),
            createElement("small", { text: execution.success === null ? "" : `${execution.elapsedMs} ms` }));
        details.append(row);
    }
    return details;
}

/**
 * 创建展示请求进度或完整回答的轮次元素
 * @param {import("./agent-round.js").RoundPreview | import("./agent-round.js").CompletedRound} round 预览中的轮次或已完成的轮次
 * @param {HTMLButtonElement[]} [actionButtons] 回答下方的可用操作
 * @returns {HTMLDivElement} 包含问题和回答的轮次容器
 */
export function createRoundElement(round, actionButtons = []) {
    // 将用户问题和助手回答放入同一个轮次容器
    const roundElement = createElement("div", { className: "agent-round" });
    const userMessage = createMessageContainer("user", "你", round.receivedAt);
    userMessage.append(createElement("p", { text: round.userText }));
    // 根据完成时间区分预览和完整回答，预览期间展开工具记录
    const isRoundCompleted = "completedAt" in round;
    const assistantMessage = isRoundCompleted
        ? createMessageContainer("assistant", "智能助手", round.completedAt, round.model)
        : createMessageContainer("assistant", "智能助手");
    if (round.toolExecutions.length > 0) {
        assistantMessage.append(createToolDetails(round.toolExecutions, !isRoundCompleted));
    }
    // 仅将最后一条助手消息作为回答正文，保留中间消息供后续请求使用
    if (isRoundCompleted) {
        assistantMessage.append(createElement("p", { text: round.modelMessages.at(-1).content }));
    } else {
        assistantMessage.append(createElement("small", { text: "正在分析" }));
    }
    if (actionButtons.length > 0) {
        const footer = createElement("footer");
        footer.append(...actionButtons);
        assistantMessage.append(footer);
    }
    roundElement.append(userMessage, assistantMessage);
    return roundElement;
}

/**
 * 获取列表、标题栏和删除提示共用的会话标题
 * @param {import("./agent-store.js").SessionSummary} sessionSummary 会话摘要
 * @returns {string} 会话标题或空会话的默认名称
 */
export function getSessionTitle(sessionSummary) {
    return sessionSummary.title === "" ? "新会话" : sessionSummary.title;
}

/**
 * 刷新会话列表并保持当前选中项可见
 * @param {HTMLElement} sessionList 列表容器
 * @param {import("./agent-store.js").SessionSummary[]} sessionSummaries 已排序的会话摘要
 * @param {string|undefined} activeSessionId 当前会话 ID
 * @param {(sessionId: string) => void} onSelectSession 选中会话时执行的操作
 */
export function renderSessions(sessionList, sessionSummaries, activeSessionId, onSelectSession) {
    sessionList.replaceChildren();
    for (const sessionSummary of sessionSummaries) {
        const title = getSessionTitle(sessionSummary);
        sessionList.append(createButton({
            className: "agent-session",
            attributes: { title, "aria-current": String(activeSessionId === sessionSummary.id) },
            children: [
                createElement("span", { text: title }),
                createElement("small", { text: `${sessionSummary.lastRound} 轮` })
            ]
        }, () => onSelectSession(sessionSummary.id)));
    }
    // 重新生成列表后滚动到当前会话，避免选中项落在可视区域下方
    const activeSessionButton = /** @type {HTMLElement} */ (sessionList.querySelector('[aria-current="true"]'));
    if (activeSessionButton != null) {
        sessionList.scrollTop = Math.max(0, activeSessionButton.offsetTop - sessionList.clientHeight + activeSessionButton.offsetHeight);
    }
}

/**
 * 展示会话记录，缺失轮次以占位提示保留原位置
 * @param {HTMLElement} chatContainer 对话容器
 * @param {(import("./agent-round.js").StoredRound|null)[]} rounds 会话的全部轮次
 * @param {boolean} canModifyLastRound 是否允许编辑或删除末轮
 * @param {object} callbacks 会话记录的交互回调
 * @param {(question: string) => void} callbacks.onSelectExampleQuestion 填入示例问题
 * @param {(roundNumber: number) => void} callbacks.onForkSession 从指定轮次分叉
 * @param {(question: string) => void} callbacks.onEditLastRound 编辑末轮提问
 * @param {() => void} callbacks.onDeleteLastRound 删除末轮
 */
export function renderHistory(chatContainer, rounds, canModifyLastRound, callbacks) {
    chatContainer.replaceChildren();
    if (rounds.length === 0) {
        const empty = createElement("div", { className: "agent-empty" });
        empty.append(createElement("h3", { text: "想了解哪些设备？" }),
            createElement("p", { className: "subtext", text: "选择一个问题开始，或在下方直接提问。" }));
        for (const question of ["最近有哪些设备上报了状态？", "汇总设备的启用和近期活跃情况。", "查看最近上报的设备及其日志。"]) {
            empty.append(createButton({ text: question }, () => callbacks.onSelectExampleQuestion(question)));
        }
        chatContainer.append(empty);
        return;
    }

    // 逐轮显示历史记录，遇到首个缺口后停止提供分叉操作
    // 后续完好的轮次仍可查看，但不能单独构成完整的历史前缀
    let isHistoryIntact = true;
    for (const [index, round] of rounds.entries()) {
        if (round == null) {
            isHistoryIntact = false;
            chatContainer.append(createElement("div", { className: "agent-notice", text: `第 ${index + 1} 轮缺失或损坏，无法显示。` }));
            continue;
        }

        const actionButtons = [];
        if (isHistoryIntact) {
            actionButtons.push(createButton({
                text: "从此处分叉",
                className: "agent-action",
                attributes: { "data-action": "fork" }
            }, () => callbacks.onForkSession(round.number)));
        }
        // 仅在可编辑会话的末轮显示编辑和删除按钮
        if (canModifyLastRound && index === rounds.length - 1) {
            actionButtons.push(createButton({ text: "编辑问题", className: "agent-action" }, () => callbacks.onEditLastRound(round.userText)));
            actionButtons.push(createButton({ text: "删除本轮", className: "agent-action agent-delete" }, callbacks.onDeleteLastRound));
        }
        chatContainer.append(createRoundElement(round, actionButtons));
    }
    // 长回答从开头展示，短回答与对应的用户问题一起留在视野内
    const lastAnswer = /** @type {HTMLElement} */ (chatContainer.lastElementChild?.querySelector(".agent-message--assistant"));
    chatContainer.scrollTop = lastAnswer?.offsetTop ?? chatContainer.scrollHeight;
}

/**
 * 插入本轮预览并滚动到最新问题
 * @param {HTMLElement} chatContainer 对话容器
 * @param {import("./agent-round.js").RoundPreview} round 待发送的轮次
 * @param {boolean} replaceLastElement 是否替换空会话提示或原末轮
 * @returns {HTMLElement} 当前预览节点
 */
export function insertRoundPreview(chatContainer, round, replaceLastElement) {
    // 只移除空会话提示或被替换的末轮节点
    // 请求失败时仍可从已保存的轮次重建对话
    if (replaceLastElement) {
        chatContainer.lastElementChild?.remove();
    }
    const preview = createRoundElement(round);
    chatContainer.append(preview);
    chatContainer.scrollTop = chatContainer.scrollHeight;
    return preview;
}

/**
 * 替换预览，在用户接近底部时跟随最新进度
 * @param {HTMLElement} preview 旧预览节点
 * @param {import("./agent-round.js").RoundPreview} round 最新进度
 * @returns {HTMLElement} 新预览节点
 */
export function updateRoundPreview(preview, round) {
    const chatContainer = preview.parentElement;
    // 在替换节点前记录用户是否停留在底部附近，避免打断向上翻阅
    const follow = chatContainer.scrollHeight - chatContainer.scrollTop - chatContainer.clientHeight < 64;
    const next = createRoundElement(round);
    preview.replaceWith(next);
    if (follow) {
        chatContainer.scrollTop = chatContainer.scrollHeight;
    }
    return next;
}