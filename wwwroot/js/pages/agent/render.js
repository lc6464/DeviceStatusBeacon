import { createButton, createElement, createTime } from "../../components/dom.js";
import { isValidRoundNumber } from "./store.js";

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
 * 创建消息容器并展示本地时间和消息说明
 * @param {"user"|"assistant"} role 消息角色
 * @param {string} displayName 显示名称
 * @param {string|null} [dateTime] 用户问题接收时间或回答完成时间
 * @param {string} [description] 提问状态或回答所用的模型名称
 * @returns {HTMLElement} 带有消息头的容器
 */
function createMessageContainer(role, displayName, dateTime, description) {
    const container = createElement("article", { className: `agent-message agent-message--${role}` });
    const header = createElement("header", { text: displayName });
    if (dateTime != null && dateTime !== "") {
        header.append(createTime(dateTime, "compact"));
    }
    // 在时间旁标明提问状态或本轮使用的模型
    if (description != null) {
        header.append(createElement("small", { text: description }));
    }
    container.append(header);
    return container;
}

/**
 * 创建工具调用摘要和执行明细，回答完成后默认折叠
 * @param {import("./round.js").ToolExecution[]} toolExecutions 按调用顺序排列的单次工具执行记录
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
 * 创建用户消息并标明尚未写入轮次历史的状态
 * @param {string} questionText 用户输入的原文
 * @param {string} [statusText] 未写入轮次历史时的状态说明
 * @param {string} [receivedAt] 服务端收到问题的时间
 * @returns {HTMLElement} 用户消息
 */
function createUserMessage(questionText, statusText, receivedAt) {
    const userMessage = createMessageContainer("user", "你", receivedAt, statusText);
    userMessage.classList.toggle("agent-pending", statusText != null);
    userMessage.append(createElement("p", { text: questionText }));
    return userMessage;
}

/**
 * 创建待处理问题的消息及可用操作
 * @param {import("./store.js").PendingQuestion} pendingQuestion 当前页面需要用户处理或只读查看的问题
 * @param {((shouldRestore: boolean) => void)|null} onResolvePendingQuestion 恢复或丢弃问题，损坏会话传入 null
 * @returns {HTMLElement} 不计入历史轮次的用户消息
 */
function createUnresolvedQuestionMessage(pendingQuestion, onResolvePendingQuestion) {
    const statusText = pendingQuestion.editing ? "编辑最后一轮 · 待处理" : "待处理";
    // 损坏会话仅保留问题原文供复制，不能恢复或丢弃问题
    if (onResolvePendingQuestion == null) {
        const userMessage = createUserMessage(pendingQuestion.text, `${statusText} · 会话已损坏`);
        userMessage.append(createElement("small", { text: "可复制问题原文，在其他会话中继续提问。" }));
        return userMessage;
    }

    // 将操作放在问题下方，长问题滚动到底部时仍能直接选择
    const userMessage = createUserMessage(pendingQuestion.text, statusText);
    userMessage.append(createElement("small", { text: "请先恢复或丢弃这个问题。" }),
        createElement("footer", {
            children: [
                createButton({ text: "恢复上次问题", className: "agent-action" }, () => onResolvePendingQuestion(true)),
                createButton({ text: "丢弃上次问题", className: "agent-action agent-delete" }, () => onResolvePendingQuestion(false))
            ]
        }));
    return userMessage;
}

/**
 * 创建损坏轮次的原位提示及可复制的提问原文
 * @param {number|null} roundNumber 摘要范围内的轮次序号，摘要无效或轮次超出范围时传入 null
 * @param {string|null} questionText 从该轮读取到的提问原文
 * @returns {HTMLElement} 损坏提示或带有提示的提问
 */
function createDamagedRoundElement(roundNumber, questionText) {
    const description = roundNumber == null ? "该轮已损坏" : `第 ${roundNumber} 轮已损坏`;
    if (questionText == null) {
        return createElement("p", { className: "agent-damaged", text: `${description}，无法读取问题和回答。` });
    }

    // 仅展示原始提问，不从损坏的模型消息中提取回答
    const userMessage = createMessageContainer("user", "你", undefined, description);
    userMessage.classList.add("agent-damaged");
    userMessage.append(createElement("p", { text: questionText }));
    return userMessage;
}

/**
 * 创建展示请求进度或完整回答的轮次元素
 * @param {import("./round.js").RoundPreview | import("./round.js").CompletedRound | import("./round.js").StoredRound} round 请求预览、保存失败的回答或已保存的轮次
 * @param {object} options 轮次展示选项
 * @param {string} [options.questionStatus] 未写入轮次历史时的状态说明
 * @param {HTMLButtonElement[]} [options.actionButtons] 回答下方的可用操作
 * @returns {HTMLDivElement} 包含问题和回答的轮次容器
 */
function createRoundElement(round, { questionStatus, actionButtons = [] }) {
    // 将用户问题和助手回答放入同一个轮次容器
    const roundElement = createElement("div", { className: "agent-round" });
    const userMessage = createUserMessage(round.userText, questionStatus, round.receivedAt);
    // 根据完成时间选择回答正文或工具进度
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
 * @param {import("./store.js").SessionSummary} sessionSummary 会话摘要
 * @returns {string} 会话标题或空会话的默认名称
 */
export function getSessionTitle(sessionSummary) {
    return sessionSummary.title === "" ? "新会话" : sessionSummary.title;
}

/**
 * 刷新会话列表并保持当前选中项可见
 * @param {HTMLElement} sessionList 列表容器
 * @param {import("./store.js").SessionSummary[]} sessionSummaries 已排序的会话摘要
 * @param {string|undefined} activeSessionId 当前会话 ID
 * @param {(sessionId: string) => void} onSelectSession 选中会话时执行的操作
 */
export function renderSessions(sessionList, sessionSummaries, activeSessionId, onSelectSession) {
    sessionList.replaceChildren();
    for (const sessionSummary of sessionSummaries) {
        const title = getSessionTitle(sessionSummary);
        // 摘要中的末轮序号无效时不推测实际轮数
        const roundCount = isValidRoundNumber(sessionSummary.lastRound, 0) ? `${sessionSummary.lastRound} 轮` : "轮次未知";
        sessionList.append(createButton({
            className: "agent-session",
            attributes: { title, "aria-current": String(activeSessionId === sessionSummary.id) },
            children: [
                createElement("span", { text: title }),
                createElement("small", { text: roundCount })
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
    const range = firstRoundNumber === lastRoundNumber ? firstRoundNumber : `${firstRoundNumber} ~ ${lastRoundNumber}`;
    return createElement("p", { className: "agent-damaged", text: `第 ${range} 轮已丢失。` });
}

/**
 * @typedef {object} HistoryCallbacks 会话记录的交互回调
 * @property {(shouldRestore: boolean) => void} onResolvePendingQuestion 恢复或丢弃未完成的问题
 * @property {(question: string) => void} onSelectExampleQuestion 填入示例问题
 * @property {(roundNumber: number) => void} onForkSession 从指定轮次分叉
 * @property {(question: string) => void} onEditLastRound 编辑末轮提问
 * @property {() => void} onDeleteLastRound 删除末轮
 */

/**
 * 按实际记录顺序生成历史轮次和摘要范围内的缺失提示
 * @param {import("./store.js").LoadedSession} activeSession 当前会话
 * @param {number} maxRounds 新会话和末轮编辑允许的最大轮次
 * @param {HistoryCallbacks} callbacks 会话记录的交互回调
 * @returns {Generator<HTMLElement>} 对话区的历史记录元素
 */
function* createHistoryElements(activeSession, maxRounds, callbacks) {
    const { rounds, summary, damaged: isDamaged, lastForkableRound } = activeSession;
    const lastRoundNumber = isValidRoundNumber(summary.lastRound, 0) ? summary.lastRound : null;
    let previousRoundNumber = 0;
    for (const round of rounds) {
        // 用一条提示覆盖整个缺口，避免按异常序号生成大量占位元素
        // 只在摘要确认的范围内推断缺失，越过边界时单独提示一次
        if (lastRoundNumber != null) {
            const gapEnd = Math.min(round.number - 1, lastRoundNumber);
            if (gapEnd > previousRoundNumber) {
                yield createMissingRoundsNotice(previousRoundNumber + 1, gapEnd);
            }
            if (previousRoundNumber <= lastRoundNumber && round.number > lastRoundNumber) {
                yield createElement("p", { className: "agent-history-divider", text: "以下轮次超出了会话摘要记录的范围" });
            }
        }

        // 损坏轮次只展示原文和提示，不提供轮次操作
        previousRoundNumber = round.number;
        if (!("modelMessages" in round)) {
            const roundNumber = lastRoundNumber != null && round.number <= lastRoundNumber ? round.number : null;
            yield createDamagedRoundElement(roundNumber, round.userText);
            continue;
        }

        const actionButtons = [];
        if (round.number <= lastForkableRound) {
            actionButtons.push(createButton({
                text: "从此处分叉",
                className: "agent-action",
                attributes: { "data-action": "fork" }
            }, () => callbacks.onForkSession(round.number)));
        }
        // 超限的完整会话仍允许逐轮删除，回到上限以内后再允许编辑
        if (!isDamaged && summary.pending == null && round.number === lastRoundNumber) {
            if (round.number <= maxRounds) {
                actionButtons.push(createButton({ text: "编辑问题", className: "agent-action" }, () => callbacks.onEditLastRound(round.userText)));
            }
            actionButtons.push(createButton({ text: "删除本轮", className: "agent-action agent-delete" }, callbacks.onDeleteLastRound));
        }
        yield createRoundElement(round, { actionButtons });
    }

    // 补上末尾缺失的区间，记录全部丢失时也只生成一条提示
    if (lastRoundNumber != null && previousRoundNumber < lastRoundNumber) {
        yield createMissingRoundsNotice(previousRoundNumber + 1, lastRoundNumber);
    }
}

/**
 * 展示当前会话的历史记录和待处理问题
 * @param {HTMLElement} chatContainer 对话容器
 * @param {import("./store.js").LoadedSession} activeSession 当前会话及可供展示的记录
 * @param {number} maxRounds 单个会话的轮次上限
 * @param {HistoryCallbacks} callbacks 会话记录的交互回调
 */
export function renderHistory(chatContainer, activeSession, maxRounds, callbacks) {
    chatContainer.replaceChildren();

    const { rounds, damaged: isDamaged, summary } = activeSession;
    if (!isDamaged && rounds.length === 0 && summary.pending == null) {
        // 会话没有轮次且没有待处理问题时，展示示例问题
        const empty = createChatPlaceholder("想了解哪些设备？", "选择一个问题开始，或在下方直接提问。");
        for (const question of ["最近有哪些设备上报了状态？", "汇总设备的启用和近期活跃情况。", "查看最近上报的设备及其日志。"]) {
            empty.append(createButton({ text: question }, () => callbacks.onSelectExampleQuestion(question)));
        }
        chatContainer.append(empty);
        return;
    }

    // 遍历实际轮次并展示在对话区，缺失轮次用提示占位，损坏轮次仅展示原始提问
    for (const element of createHistoryElements(activeSession, maxRounds, callbacks)) {
        chatContainer.append(element);
    }

    // 没有实际记录且无法从摘要确定缺失区间时，保留损坏提示及待处理问题
    if (isDamaged && chatContainer.childElementCount === 0) {
        const notice = createChatPlaceholder("会话已损坏", "没有可供展示的轮次，请在备份当前会话信息后删除整个会话。");
        notice.classList.add("agent-error");
        chatContainer.append(notice);
    }

    // 在已保存的历史之后单独展示待处理问题，损坏会话不提供写入操作
    if (summary.pending != null) {
        chatContainer.append(createUnresolvedQuestionMessage(summary.pending, isDamaged ? null : callbacks.onResolvePendingQuestion));
    }
    scrollToLatestAnswer(chatContainer);
}

/**
 * 展示最新回答的开头，末尾没有回答时滚动到底部
 * @param {HTMLElement} chatContainer 对话容器
 */
function scrollToLatestAnswer(chatContainer) {
    // 只查找末轮的回答，避免滚动到待处理问题或损坏提示之前
    const lastAnswer = /** @type {HTMLElement} */ (chatContainer.lastElementChild?.querySelector(".agent-message--assistant"));
    chatContainer.scrollTop = lastAnswer?.offsetTop ?? chatContainer.scrollHeight;
}

/**
 * 插入本轮预览并滚动到最新问题
 * @param {HTMLElement} chatContainer 对话容器
 * @param {import("./round.js").RoundPreview} round 待发送的轮次
 * @param {boolean} replaceLastElement 是否替换空会话提示或原末轮
 * @returns {HTMLElement} 当前预览节点
 */
export function insertRoundPreview(chatContainer, round, replaceLastElement) {
    // 只移除空会话提示或被替换的末轮节点
    // 请求失败时仍可从已保存的轮次重建对话
    if (replaceLastElement) {
        chatContainer.lastElementChild?.remove();
    }
    const preview = createRoundElement(round, { questionStatus: "请求中" });
    chatContainer.append(preview);
    chatContainer.scrollTop = chatContainer.scrollHeight;
    return preview;
}

/**
 * 更新请求进度或展示未能保存的完整回答
 * @param {HTMLElement} preview 旧预览节点
 * @param {import("./round.js").RoundPreview | import("./round.js").CompletedRound} round 最新进度或未保存的完整回答
 * @returns {HTMLElement} 新预览节点
 */
export function updateRoundPreview(preview, round) {
    const chatContainer = preview.parentElement;
    // 在替换节点前记录用户是否停留在底部附近，避免打断向上翻阅
    const shouldFollowProgress = chatContainer.scrollHeight - chatContainer.scrollTop - chatContainer.clientHeight < 64;
    const isAnswerComplete = "completedAt" in round;
    const next = createRoundElement(round, { questionStatus: isAnswerComplete ? "回答未保存" : "请求中" });
    preview.replaceWith(next);
    if (shouldFollowProgress) {
        // 完整回答从头展示，工具执行期间跟随最新进度
        if (isAnswerComplete) {
            scrollToLatestAnswer(chatContainer);
        } else {
            chatContainer.scrollTop = chatContainer.scrollHeight;
        }
    }
    return next;
}