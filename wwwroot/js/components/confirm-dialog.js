/** @import { ElementOptions } from "./dom.js" */

import { createButton, createElement, createLabel } from "./dom.js";

let nextDialogId = 1;

/**
 * @typedef {object} ConfirmDialogInput 确认输入及校验要求
 * @property {string} [label] 输入框标签
 * @property {string} [placeholder] 输入提示
 * @property {ElementOptions["attributes"]} [attributes] 输入框属性
 * @property {string} [expectedValue] 需要用户输入的确认内容
 * @property {string} [mismatchMessage] 确认内容不匹配时的提示
 */

/** @typedef {{confirmed: boolean, inputValue: string|null}} ConfirmDialogResult 确认结果及去除首尾空白的输入 */

/**
 * 打开确认弹窗并等待用户确认或取消
 * @param {object} [options] 弹窗选项
 * @param {string} [options.title] 弹窗标题
 * @param {string} [options.message] 确认说明
 * @param {string} [options.confirmButtonText] 确认按钮文字
 * @param {string} [options.cancelButtonText] 取消按钮文字
 * @param {string} [options.variant] 确认按钮样式
 * @param {boolean} [options.hideCancel] 是否隐藏取消按钮
 * @param {boolean} [options.confirmOnInputEnter] 是否允许在输入框中回车确认
 * @param {ConfirmDialogInput} [options.input] 确认输入及校验要求
 * @returns {Promise<ConfirmDialogResult>} 用户确认或取消后的结果
 */
export async function showConfirmDialog({
    title = "确认操作",
    message = "",
    confirmButtonText = "确认",
    cancelButtonText = "取消",
    variant = "default",
    hideCancel = false,
    confirmOnInputEnter,
    input
} = {}) {
    const dialogId = nextDialogId++;
    const titleId = `confirm-dialog-title-${dialogId}`;
    const messageId = `confirm-dialog-message-${dialogId}`;

    const dialog = createElement("dialog", {
        className: "confirm-dialog",
        attributes: { "aria-labelledby": titleId, "aria-describedby": messageId }
    });

    const body = createElement("div", {
        children: [
            createElement("h2", { id: titleId, text: title }),
            createElement("p", { id: messageId, text: message })
        ]
    });
    let inputElement = null;
    let errorElement = null;
    if (input != null) {
        inputElement = createElement("input", {
            id: `confirm-dialog-input-${dialogId}`,
            className: "field__input",
            attributes: {
                type: "text",
                autocomplete: "off",
                placeholder: input.placeholder,
                ...input.attributes
            }
        });

        errorElement = createElement("div", { attributes: { role: "alert" } });
        body.append(
            createLabel(inputElement, { text: input.label ?? "确认输入" }),
            inputElement,
            errorElement
        );
    }

    /** @type {PromiseWithResolvers<ConfirmDialogResult>} */
    const { promise, resolve } = Promise.withResolvers();
    const shouldConfirmOnInputEnter = confirmOnInputEnter ?? (variant !== "danger");

    // 按钮和键盘共用同一个 Promise，只采用第一次确认或取消的结果
    const cancel = () => resolve({ confirmed: false, inputValue: null });
    const confirm = () => {
        // 先检查输入框的原生约束，再核对需要用户确认的内容
        if (inputElement != null && !inputElement.reportValidity()) {
            return;
        }

        const inputValue = inputElement?.value.trim() ?? null;
        if (input?.expectedValue !== undefined && inputValue !== input.expectedValue) {
            if (errorElement != null) {
                errorElement.textContent = input.mismatchMessage ?? "输入内容不匹配。";
            }
            inputElement?.focus();
            inputElement?.select();
            return;
        }

        resolve({ confirmed: true, inputValue });
    };

    // 按展示顺序创建操作按钮，单按钮提示仍允许按 Escape 取消
    const footerButtons = [];
    if (!hideCancel) {
        footerButtons.push(createButton({ text: cancelButtonText, className: "button button--secondary" }, cancel));
    }
    const confirmClass = variant === "danger" ? "button button--danger" : "button button--primary";
    const confirmButton = createButton({ text: confirmButtonText, className: confirmClass }, confirm);
    footerButtons.push(confirmButton);
    dialog.append(body, createElement("footer", { children: footerButtons }));

    inputElement?.addEventListener("keydown", event => {
        if (!shouldConfirmOnInputEnter || event.key !== "Enter" || event.isComposing) {
            return;
        }

        event.preventDefault();
        confirm();
    });

    dialog.addEventListener("cancel", event => {
        event.preventDefault();
        cancel();
    });

    // 弹窗由浏览器或其他代码关闭时也应结束等待
    dialog.addEventListener("close", cancel, { once: true });

    document.body.append(dialog);
    try {
        dialog.showModal();
        (inputElement ?? confirmButton).focus();
        // 等待用户操作完成后再进入 finally 清理弹窗
        return await promise;
    } finally {
        dialog.close();
        dialog.remove();
    }
}