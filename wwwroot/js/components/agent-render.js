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

/**
 * 生成工具开始执行时的进度提示
 * @param {string} name 协议中的工具名
 * @returns {string} 包含查询对象的提示文字
 */
export function toolProgress(name) {
    return `正在查询${toolNames[name] ?? "设备信息"}`;
}

/**
 * 创建元素，模型和设备返回的内容一律作为纯文本显示
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag 元素标签名
 * @param {string} className 样式类名，空字符串表示无需指定
 * @param {string} [text] 元素文本
 * @returns {HTMLElementTagNameMap[K]} 新建的元素
 */
export function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className !== "") {
        node.className = className;
    }
    if (text !== undefined) {
        node.textContent = text;
    }
    return node;
}

/**
 * 创建不触发表单提交的操作按钮
 * @param {string} label 按钮文字
 * @param {() => void} handler 点击时执行的操作
 * @param {string} [className] 按钮样式类名
 * @returns {HTMLButtonElement} 已绑定操作的按钮
 */
export function action(label, handler, className = "agent-action") {
    const button = element("button", className, label);
    button.type = "button";
    button.addEventListener("click", handler);
    return button;
}

/**
 * 创建消息容器并按本地时间展示服务端时间
 * @param {"user"|"assistant"} role 消息角色
 * @param {string} name 显示名称
 * @param {string|null} [timestamp] 用户问题接收时间或回答完成时间
 * @returns {HTMLElement} 带有消息头的容器
 */
function message(role, name, timestamp) {
    const node = element("article", `agent-message agent-message--${role}`);
    const meta = element("header", "", name);
    if (timestamp != null && timestamp !== "") {
        const date = new Date(timestamp);
        const time = element("time", "", timeFormatter.format(date));
        time.dateTime = timestamp;
        time.title = date.toLocaleString();
        meta.append(time);
    }
    node.append(meta);
    return node;
}

/**
 * 展示工具调用摘要，回答完成后默认折叠
 * @param {import("./agent-round.js").ToolExecution[]} executions 按调用顺序排列的单次工具执行记录
 * @param {boolean} pending 是否仍在等待本轮回答
 * @returns {HTMLDetailsElement} 可展开的工具调用记录
 */
function toolSummary(executions, pending) {
    const details = element("details", "agent-tools");
    const failures = executions.filter(execution => execution.success === false).length;
    details.open = pending;
    details.append(element("summary", "", `工具调用 · 共 ${executions.length} 次${failures > 0 ? `，${failures} 次失败` : ""}`));
    for (const execution of executions) {
        const row = element("div", "agent-tool-execution");
        const label = execution.success === null ? "查询中" : execution.success ? "完成" : "失败";
        row.classList.toggle("agent-tool-execution--failed", execution.success === false);
        row.append(element("strong", "", toolNames[execution.name] ?? execution.name),
            element("span", "", execution.summary == null || execution.summary === "" ? label : execution.summary),
            element("small", "", execution.success === null ? "" : `${execution.elapsedMs} ms`));
        details.append(row);
    }
    return details;
}

/**
 * 以同一结构展示请求进度和最终回答
 * @param {import("./agent-round.js").RoundPreview | import("./agent-round.js").CompletedRound} round
 * @param {HTMLButtonElement[]} [controls] 回答下方的可用操作
 * @returns {HTMLDivElement} 包含问题和回答的轮次容器
 */
export function renderRound(round, controls = []) {
    const pair = element("div", "agent-round");
    const user = message("user", "你", round.receivedAt);
    user.append(element("div", "agent-message__text", round.userText));
    const completed = "completedAt" in round;
    const assistant = message("assistant", "智能助手", completed ? round.completedAt : null);
    if (round.toolExecutions.length > 0) {
        assistant.append(toolSummary(round.toolExecutions, !completed));
    }
    if (completed) {
        assistant.append(element("div", "agent-message__text", round.modelMessages.at(-1).content));
    } else {
        assistant.append(element("div", "agent-progress", "正在分析"));
    }
    if (controls.length > 0) {
        const actions = element("footer", "");
        actions.append(...controls);
        assistant.append(actions);
    }
    pair.append(user, assistant);
    return pair;
}

/**
 * 为列表、标题栏和删除提示生成一致的会话名称
 * @param {import("./agent-store.js").Session} item 会话摘要
 * @returns {string} 会话标题或空会话的默认名称
 */
export function sessionTitle(item) {
    return item.title === "" ? "新会话" : item.title;
}

/**
 * 刷新会话列表并保持当前选中项可见
 * @param {HTMLElement} list 列表容器
 * @param {import("./agent-store.js").Session[]} sessions 已排序的会话摘要
 * @param {string|undefined} active 当前会话 ID
 * @param {(id: string) => void} select 选中会话时执行的操作
 */
export function renderSessions(list, sessions, active, select) {
    list.replaceChildren();
    for (const item of sessions) {
        const button = action("", () => select(item.id), "agent-session");
        button.setAttribute("aria-current", String(active === item.id));
        button.title = sessionTitle(item);
        button.append(element("span", "agent-session__title", button.title),
            element("span", "agent-session__meta", `${item.lastRound} 轮`));
        list.append(button);
    }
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
        const empty = element("div", "agent-empty");
        empty.append(element("h3", "", "想了解哪些设备？"),
            element("p", "subtext", "选择一个问题开始，或在下方直接提问。"));
        for (const question of ["最近有哪些设备上报了状态？", "汇总设备的启用和近期活跃情况", "查看最近上报的设备及其日志"]) {
            empty.append(action(question, () => suggest(question), "agent-suggestion"));
        }
        chat.append(empty);
        return;
    }

    // 首个损坏轮次之后的内容仍可查看，分叉只允许复制连续完好的前缀
    let intact = true;
    for (const [index, round] of rounds.entries()) {
        if (round == null) {
            intact = false;
            chat.append(element("div", "agent-notice", `第 ${index + 1} 轮缺失或损坏，无法显示。`));
            continue;
        }

        const buttons = [];
        if (intact) {
            const branch = action("从此处分叉", () => fork(round.number));
            branch.dataset.action = "fork";
            buttons.push(branch);
        }
        if (canEdit && index === rounds.length - 1) {
            buttons.push(action("编辑问题", () => edit(round.userText)));
            buttons.push(action("删除本轮", remove, "agent-action agent-delete"));
        }
        chat.append(renderRound(round, buttons));
    }
    // 长回答从开头展示，短回答与对应的用户问题一起留在视野内
    const answer = /** @type {HTMLElement} */ (chat.lastElementChild?.querySelector(".agent-message--assistant"));
    chat.scrollTop = answer?.offsetTop ?? chat.scrollHeight;
}