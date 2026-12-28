/** @import { MessageElements } from "./render.js" */
/** @import { CompletedRound, ToolExecution } from "./round.js" */
/** @import { Draft } from "./session-store.js" */

import { createButton, createElement, createTime } from "../../components/dom.js";
import {
    createMessageContainer, createToolDetails, createToolRow, createUserMessage, formatToolSummary, scrollToLatestAnswer
} from "./render.js";

/** 管理单次请求的提问、工具进度和未保存的回答 */
export class AgentRoundPreview {
    /** 对话滚动区域 */
    #chatContainer;
    /** @type {MessageElements} 本轮用户消息及其保存状态 */
    #userMessage;
    /** 本轮助手消息及其消息头 */
    #assistantMessage = createMessageContainer("assistant", "智能助手");
    /** 模型或工具的当前进度 */
    #progressLabel = createElement("small", { text: "正在发送", attributes: { role: "status" } });
    /** @type {ReturnType<typeof createToolDetails>} 首次调用工具时插入的明细列表和汇总标题 */
    #toolExecutionList;
    /** 本轮已失败的工具调用次数 */
    #failedToolExecutionCount = 0;

    /** 用户是否仍在对话底部附近 */
    get #isNearBottom() {
        return this.#chatContainer.scrollHeight - this.#chatContainer.scrollTop - this.#chatContainer.clientHeight < 64;
    }

    /**
     * 在对话末尾展示本轮提问
     * @param {HTMLElement} chatContainer 对话容器
     * @param {Draft} pendingQuestion 已发送的问题
     */
    constructor(chatContainer, pendingQuestion) {
        this.#chatContainer = chatContainer;
        this.#userMessage = createUserMessage(pendingQuestion.text, "请求中");
        this.#assistantMessage.container.append(this.#progressLabel);

        // 编辑时替换原末轮，首次提问时移除示例
        // 追加时撤下原末轮的修改入口，保存失败后也不能修改已保存的历史
        const lastChatElement = chatContainer.lastElementChild;
        if (pendingQuestion.isEditingLastRound || lastChatElement.matches(".agent-empty")) {
            lastChatElement.remove();
        } else {
            for (const button of lastChatElement.querySelectorAll("[data-action=edit], [data-action=delete]")) {
                button.remove();
            }
        }

        chatContainer.append(createElement("div", {
            className: "agent-round",
            children: [this.#userMessage.container, this.#assistantMessage.container]
        }));
        chatContainer.scrollTop = chatContainer.scrollHeight;
    }

    /**
     * 展示模型进度，首次响应时补上提问时间
     * @param {string} statusText 模型状态
     * @param {string} [receivedAt] 服务端收到提问的时间
     */
    showModelProgress(statusText, receivedAt) {
        if (receivedAt != null) {
            this.#userMessage.descriptionLabel.before(createTime(receivedAt, "compact"));
        }
        this.#progressLabel.textContent = statusText;
    }

    /**
     * 追加工具调用或更新最后一次调用的结果
     * @param {ToolExecution} toolExecution 当前执行记录
     * @param {number} toolExecutionCount 本轮已发起的工具调用总数
     */
    updateToolExecution(toolExecution, toolExecutionCount) {
        // 仅在用户停留在底部附近时跟随进度，保留手动折叠的状态
        const shouldFollowProgress = this.#isNearBottom;
        if (this.#toolExecutionList == null) {
            this.#toolExecutionList = createToolDetails([]);
            this.#toolExecutionList.detailsElement.open = true;
            this.#progressLabel.before(this.#toolExecutionList.detailsElement);
        }

        // 按调用进度追加或替换明细行，收到结果时替换正在查询的一行
        const toolRow = createToolRow(toolExecution);
        if (toolExecution.success === null) {
            // 开始调用工具时追加新行，显示正在查询的状态
            this.#toolExecutionList.detailsElement.append(toolRow);
            this.#progressLabel.textContent = "正在执行工具调用";
        } else {
            // 工具调用完成时替换最后一行，显示成功或失败的状态
            if (!toolExecution.success) {
                this.#failedToolExecutionCount++;
            }
            this.#toolExecutionList.detailsElement.lastElementChild.replaceWith(toolRow);
            this.#progressLabel.textContent = "正在分析查询结果";
        }
        // 更新汇总标题，显示工具调用总数和已失败的工具调用次数
        this.#toolExecutionList.summaryElement.textContent = formatToolSummary(
            toolExecutionCount, this.#failedToolExecutionCount
        );
        if (shouldFollowProgress) {
            this.#chatContainer.scrollTop = this.#chatContainer.scrollHeight;
        }
    }

    /**
     * 展示完整回答预览，保留未保存标识
     * @param {CompletedRound} completedRound 已校验的完整轮次
     */
    showCompletedAnswer(completedRound) {
        const shouldFollowProgress = this.#isNearBottom;
        this.#userMessage.descriptionLabel.textContent = "正在保存";
        this.#assistantMessage.header.append(
            createTime(completedRound.completedAt, "compact"),
            createElement("small", { text: completedRound.model })
        );
        if (this.#toolExecutionList != null) {
            this.#toolExecutionList.detailsElement.open = false;
        }
        this.#progressLabel.replaceWith(createElement("p", { text: completedRound.modelMessages.at(-1).content }));
        if (shouldFollowProgress) {
            scrollToLatestAnswer(this.#chatContainer);
        }
    }

    /**
     * 在回答旁显示保存错误、复制提醒和重新加载入口
     * @param {string} errorMessage 保存失败的原因
     * @param {() => void} onReload 重新加载会话
     */
    showSaveError(errorMessage, onReload) {
        this.#userMessage.descriptionLabel.textContent = "回答未保存";
        this.#assistantMessage.header.after(createElement("div", {
            className: "agent-error",
            attributes: { role: "alert" },
            text: `${errorMessage}请在重新加载或离开前复制回答。`,
            children: [createButton({ text: "重新加载", className: "agent-action" }, onReload)]
        }));
    }
}