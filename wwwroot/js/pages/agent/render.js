/** @import { StoredRound, ToolExecution } from "./round.js" */
/** @import { Draft, LoadedSession } from "./session-store.js" */

import { createButton, createElement, createTime } from "../../components/dom.js";
import { toolDisplayNames } from "./options.js";
import { isValidRoundNumber } from "./round.js";

/** 新会话中可直接填入输入框的示例问题 */
const exampleQuestions = [
    "最近有哪些设备上报了状态？",
    "汇总设备的启用和近期活跃情况。",
    "查看最近上报的设备及其日志。"
];

/**
 * @typedef {object} MessageElements 消息及其头部元素
 * @property {HTMLElement} container 消息容器
 * @property {HTMLElement} header 消息头
 * @property {HTMLElement|null} descriptionLabel 提问状态或回答使用的模型名称
 */

/**
 * 创建消息容器并展示本地时间和消息说明
 * @param {"user"|"assistant"} role 消息角色
 * @param {string} displayName 显示名称
 * @param {string|null} [dateTime] 用户问题接收时间或回答完成时间
 * @param {string} [description] 提问状态或回答所用的模型名称
 * @returns {MessageElements} 消息容器、消息头和可选的说明元素
 */
export function createMessageContainer(role, displayName, dateTime, description) {
    const container = createElement("article", { className: `agent-message agent-message--${role}` });
    const header = createElement("header", { text: displayName });
    if (dateTime != null && dateTime !== "") {
        header.append(createTime(dateTime, "compact"));
    }
    // 在时间旁标明提问状态或本轮使用的模型
    const descriptionLabel = description == null ? null : createElement("small", { text: description });
    if (descriptionLabel != null) {
        header.append(descriptionLabel);
    }
    container.append(header);
    return { container, header, descriptionLabel };
}

/**
 * 创建显示单次工具调用进度或结果的明细行
 * @param {ToolExecution} toolExecution 工具调用记录
 * @returns {HTMLDivElement} 工具名称、摘要和耗时
 */
export function createToolRow(toolExecution) {
    const toolRow = createElement("div");
    // 查找工具显示名称，未收录的工具沿用协议名
    const displayName = Object.hasOwn(toolDisplayNames, toolExecution.name) ? toolDisplayNames[toolExecution.name] : toolExecution.name;
    const statusText = toolExecution.success === null ? "查询中" : toolExecution.success ? "完成" : "失败";
    const summaryText = toolExecution.summary == null || toolExecution.summary === "" ? statusText : toolExecution.summary;
    toolRow.classList.toggle("agent-error", toolExecution.success === false);
    toolRow.append(createElement("strong", { text: displayName }),
        createElement("span", { text: summaryText }),
        createElement("small", { text: toolExecution.success === null ? "" : `${toolExecution.elapsedMs} ms` }));
    return toolRow;
}

/**
 * 汇总工具执行次数与失败次数
 * @param {number} toolExecutionCount 本轮已发起的调用次数
 * @param {number} failedToolExecutionCount 其中已失败的次数
 * @returns {string} 工具列表标题
 */
export function formatToolSummary(toolExecutionCount, failedToolExecutionCount) {
    const failureText = failedToolExecutionCount > 0 ? `，${failedToolExecutionCount} 次失败` : "";
    return `工具调用 · 共 ${toolExecutionCount} 次${failureText}`;
}

/**
 * 创建工具调用明细，完整回答默认折叠
 * @param {ToolExecution[]} toolExecutions 已收到的工具记录
 * @returns {{detailsElement: HTMLDetailsElement, summaryElement: HTMLElement}} 工具调用列表和汇总标题
 */
export function createToolDetails(toolExecutions) {
    const detailsElement = createElement("details", { className: "agent-tools" });
    // 仅统计已明确失败的调用，尚未返回结果的调用仍计入总数
    const failedToolExecutionCount = toolExecutions.filter(toolExecution => toolExecution.success === false).length;
    const summaryText = formatToolSummary(toolExecutions.length, failedToolExecutionCount);
    const summaryElement = createElement("summary", { text: summaryText });
    detailsElement.append(summaryElement);
    for (const toolExecution of toolExecutions) {
        detailsElement.append(createToolRow(toolExecution));
    }
    return { detailsElement, summaryElement };
}

/**
 * 创建用户消息并标明尚未写入轮次历史的状态
 * @param {string} questionText 用户输入的原文
 * @param {string|null} statusText 未写入轮次历史时的状态说明
 * @param {string} [receivedAt] 服务端收到问题的时间
 * @returns {MessageElements} 用户消息及其时间和状态的更新位置
 */
export function createUserMessage(questionText, statusText, receivedAt) {
    const userMessage = createMessageContainer("user", "你", receivedAt, statusText);
    userMessage.container.classList.toggle("agent-pending", statusText != null);
    userMessage.container.append(createElement("p", { text: questionText }));
    return userMessage;
}

/**
 * 创建待处理问题的消息及可用操作
 * @param {Draft} pendingQuestion 当前页面需要用户处理或只读查看的问题
 * @param {((shouldRestore: boolean) => void)|null} onResolvePendingQuestion 恢复或丢弃问题，损坏会话传入 null
 * @returns {HTMLElement} 不计入历史轮次的用户消息
 */
function createUnresolvedQuestionMessage(pendingQuestion, onResolvePendingQuestion) {
    let pendingStatusText = pendingQuestion.isEditingLastRound ? "编辑最后一轮 · 待处理" : "待处理";
    let noticeElements;

    if (onResolvePendingQuestion == null) {
        // 损坏会话仅保留问题原文供复制，不能恢复或丢弃问题
        pendingStatusText += " · 会话已损坏";
        noticeElements = [createElement("small", { text: "可复制问题原文，在其他会话中继续提问。" })];
    } else {
        // 将操作放在问题下方，长问题滚动到底部时仍能直接选择
        noticeElements = [
            createElement("small", { text: "请先恢复或丢弃这个问题。" }),
            createElement("footer", {
                children: [
                    createButton({ text: "恢复上次问题", className: "agent-action" }, () => onResolvePendingQuestion(true)),
                    createButton({ text: "丢弃上次问题", className: "agent-action agent-delete" }, () => onResolvePendingQuestion(false))
                ]
            })
        ];
    }

    const pendingQuestionElement = createUserMessage(pendingQuestion.text, pendingStatusText).container;
    pendingQuestionElement.append(...noticeElements);
    return pendingQuestionElement;
}

/**
 * 创建损坏轮次的原位提示及可复制的提问原文
 * @param {number|null} displayRoundNumber 摘要范围内的轮次序号，摘要无效或轮次超出范围时传入 null
 * @param {string|null} recoveredQuestionText 从该轮读取到的提问原文
 * @returns {HTMLElement} 损坏提示或带有提示的提问
 */
function createDamagedRoundElement(displayRoundNumber, recoveredQuestionText) {
    const damageMessage = displayRoundNumber == null ? "该轮已损坏" : `第 ${displayRoundNumber} 轮已损坏`;
    if (recoveredQuestionText == null) {
        return createElement("p", { className: "agent-damaged", text: `${damageMessage}，无法读取问题和回答。` });
    }

    // 仅展示原始提问，不从损坏的模型消息中提取回答
    const recoveredQuestionElement = createMessageContainer("user", "你", null, damageMessage).container;
    recoveredQuestionElement.classList.add("agent-damaged");
    recoveredQuestionElement.append(createElement("p", { text: recoveredQuestionText }));
    return recoveredQuestionElement;
}

/**
 * 创建已保存的问答及其可用操作
 * @param {StoredRound} storedRound 已保存的完整轮次
 * @param {HTMLButtonElement[]} actionButtons 回答下方的操作
 * @returns {HTMLDivElement} 包含问题和回答的轮次容器
 */
function createStoredRoundElement(storedRound, actionButtons) {
    const roundElement = createElement("div", { className: "agent-round" });
    const userMessageElement = createUserMessage(storedRound.userText, null, storedRound.receivedAt).container;
    const assistantMessageElement = createMessageContainer("assistant", "智能助手", storedRound.completedAt, storedRound.model).container;
    if (storedRound.toolExecutions.length > 0) {
        assistantMessageElement.append(createToolDetails(storedRound.toolExecutions).detailsElement);
    }

    // 仅展示最终回答，中间消息保留在模型上下文中
    assistantMessageElement.append(createElement("p", { text: storedRound.modelMessages.at(-1).content }));
    if (actionButtons.length > 0) {
        assistantMessageElement.append(createElement("footer", { children: actionButtons }));
    }
    roundElement.append(userMessageElement, assistantMessageElement);
    return roundElement;
}

/**
 * 创建对话区居中展示的标题和说明
 * @param {string} title 提示标题
 * @param {string} description 状态说明
 * @returns {HTMLDivElement} 可追加操作按钮的空白页提示
 */
export function createChatPlaceholder(title, description) {
    return createElement("div", {
        className: "agent-empty", children: [
            createElement("h3", { text: title }),
            createElement("p", { className: "subtext", text: description })
        ]
    });
}

/**
 * 创建单轮或连续多轮的丢失提示
 * @param {number} firstRoundNumber 丢失的首轮序号
 * @param {number} lastRoundNumber 丢失的末轮序号
 * @returns {HTMLParagraphElement} 对应整个丢失区间的提示
 */
function createMissingRoundsNotice(firstRoundNumber, lastRoundNumber) {
    const roundRangeText = firstRoundNumber === lastRoundNumber
        ? String(firstRoundNumber)
        : `${firstRoundNumber} ~ ${lastRoundNumber}`;
    return createElement("p", { className: "agent-damaged", text: `第 ${roundRangeText} 轮已丢失。` });
}

/**
 * @typedef {object} HistoryCallbacks 会话记录的交互回调
 * @property {(shouldRestore: boolean) => void} onResolvePendingQuestion 恢复或丢弃未完成的问题
 * @property {(questionText: string) => void} onSelectExampleQuestion 填入示例问题
 * @property {(roundNumber: number) => void} onForkSession 从指定轮次分叉
 * @property {(questionText: string) => void} onEditLastRound 编辑末轮提问
 * @property {() => void} onDeleteLastRound 删除末轮
 */

/**
 * 按实际记录顺序生成历史轮次和摘要范围内的缺失提示
 * @param {LoadedSession} activeSession 当前会话
 * @param {number} maxRounds 单个会话的轮次上限
 * @param {HistoryCallbacks} callbacks 会话记录的交互回调
 * @returns {Generator<HTMLElement>} 对话区的历史记录元素
 */
function* createHistoryElements(activeSession, maxRounds, callbacks) {
    const { loadedRounds, sessionSummary, isDamaged, lastForkableRoundNumber } = activeSession;
    const lastRoundNumber = isValidRoundNumber(sessionSummary.lastRoundNumber, 0) ? sessionSummary.lastRoundNumber : null;
    let previousRoundNumber = 0;
    for (const round of loadedRounds) {
        // 用一条提示覆盖整个缺口，避免按异常序号生成大量占位元素
        // 只在摘要确认的范围内推断缺失，越过边界时单独提示一次
        if (lastRoundNumber != null) {
            const lastMissingRoundNumber = Math.min(round.roundNumber - 1, lastRoundNumber);
            if (lastMissingRoundNumber > previousRoundNumber) {
                yield createMissingRoundsNotice(previousRoundNumber + 1, lastMissingRoundNumber);
            }
            if (previousRoundNumber <= lastRoundNumber && round.roundNumber > lastRoundNumber) {
                yield createElement("p", { className: "agent-history-divider", text: "以下轮次超出了会话摘要记录的范围" });
            }
        }

        // 损坏轮次只展示原文和提示，不提供轮次操作
        previousRoundNumber = round.roundNumber;
        if (!("modelMessages" in round)) {
            const displayRoundNumber = lastRoundNumber != null && round.roundNumber <= lastRoundNumber
                ? round.roundNumber
                : null;
            yield createDamagedRoundElement(displayRoundNumber, round.userText);
            continue;
        }

        const actionButtons = [];
        if (round.roundNumber <= lastForkableRoundNumber) {
            actionButtons.push(createButton({
                text: "从此处分叉",
                className: "agent-action",
                attributes: { "data-action": "fork" }
            }, () => callbacks.onForkSession(round.roundNumber)));
        }
        // 为完整会话的末轮创建操作入口
        if (!isDamaged && sessionSummary.pending == null && round.roundNumber === lastRoundNumber) {
            // 轮次超限时仅允许逐轮删除，回到上限以内后才能编辑
            if (round.roundNumber <= maxRounds) {
                actionButtons.push(createButton({
                    text: "编辑问题",
                    className: "agent-action",
                    attributes: { "data-action": "edit" }
                }, () => callbacks.onEditLastRound(round.userText)));
            }
            actionButtons.push(createButton({
                text: "删除本轮",
                className: "agent-action agent-delete",
                attributes: { "data-action": "delete" }
            }, callbacks.onDeleteLastRound));
        }
        yield createStoredRoundElement(round, actionButtons);
    }

    // 补上末尾缺失的区间，记录全部丢失时也只生成一条提示
    if (lastRoundNumber != null && previousRoundNumber < lastRoundNumber) {
        yield createMissingRoundsNotice(previousRoundNumber + 1, lastRoundNumber);
    }
}

/**
 * 展示当前会话的历史记录和待处理问题
 * @param {HTMLElement} chatContainer 对话容器
 * @param {LoadedSession} activeSession 当前会话及可供展示的记录
 * @param {number} maxRounds 单个会话的轮次上限
 * @param {HistoryCallbacks} callbacks 会话记录的交互回调
 */
export function renderHistory(chatContainer, activeSession, maxRounds, callbacks) {
    chatContainer.replaceChildren();

    const { loadedRounds, isDamaged, sessionSummary } = activeSession;
    if (!isDamaged && loadedRounds.length === 0 && sessionSummary.pending == null) {
        // 会话没有轮次且没有待处理问题时，展示示例问题
        const emptySessionPlaceholder = createChatPlaceholder("想了解哪些设备？", "选择一个问题开始，或在下方直接提问。");
        for (const questionText of exampleQuestions) {
            emptySessionPlaceholder.append(createButton({ text: questionText }, () => callbacks.onSelectExampleQuestion(questionText)));
        }
        chatContainer.append(emptySessionPlaceholder);
        return;
    }

    // 遍历实际轮次并展示在对话区，缺失轮次用提示占位，损坏轮次仅展示原始提问
    for (const historyElement of createHistoryElements(activeSession, maxRounds, callbacks)) {
        chatContainer.append(historyElement);
    }

    // 没有实际记录且无法从摘要确定缺失区间时，保留损坏提示及待处理问题
    if (isDamaged && chatContainer.childElementCount === 0) {
        const damagedSessionPlaceholder = createChatPlaceholder("会话已损坏", "没有可供展示的轮次，请在备份当前会话信息后删除整个会话。");
        damagedSessionPlaceholder.classList.add("agent-error");
        chatContainer.append(damagedSessionPlaceholder);
    }

    // 在已保存的历史之后单独展示待处理问题，损坏会话不提供写入操作
    if (sessionSummary.pending != null) {
        chatContainer.append(createUnresolvedQuestionMessage(sessionSummary.pending, isDamaged ? null : callbacks.onResolvePendingQuestion));
    }
    scrollToLatestAnswer(chatContainer);
}

/**
 * 展示最新回答的开头，末尾没有回答时滚动到底部
 * @param {HTMLElement} chatContainer 对话容器
 */
export function scrollToLatestAnswer(chatContainer) {
    // 只查找末轮的回答，避免滚动到待处理问题或损坏提示之前
    const lastAnswerElement = /** @type {HTMLElement} */ (chatContainer.lastElementChild?.querySelector(".agent-message--assistant"));
    chatContainer.scrollTop = lastAnswerElement?.offsetTop ?? chatContainer.scrollHeight;
}