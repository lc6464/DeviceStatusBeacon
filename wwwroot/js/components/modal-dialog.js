import { createElement } from "./dom.js";

let nextModalDialogId = 1;

/**
 * @typedef {object} ModalDialog 已打开的模态弹窗
 * @property {() => void} close 关闭弹窗
 * @property {(nextContent: Node) => void} setContent 替换正文
 * @property {(...buttons: HTMLButtonElement[]) => void} prependFooterButtons 在页脚已有按钮前插入操作按钮
 */

/**
 * 打开模态弹窗并在关闭后移除弹窗节点
 * @param {object} [options] 弹窗选项
 * @param {string} [options.title] 弹窗标题
 * @param {Node} [options.content] 正文节点
 * @param {HTMLButtonElement[]} [options.footerButtons] 按显示顺序排列的页脚按钮
 * @param {string} [options.className] 附加样式类名
 * @param {HTMLElement} [options.initialFocus] 打开时优先聚焦的控件
 * @returns {ModalDialog} 当前弹窗的操作方法
 */
export function openModalDialog({
    title = "详情",
    content,
    footerButtons = [],
    className = "",
    initialFocus
} = {}) {
    const dialogId = nextModalDialogId++;
    const titleId = `modal-dialog-title-${dialogId}`;

    // 将标题与正文放在同一滚动区域，页脚按钮保持可见
    const heading = createElement("h2", { id: titleId, text: title });
    const body = createElement("div", { children: [heading, content] });
    const footer = createElement("footer", { children: footerButtons });
    const dialog = createElement("dialog", {
        className: className === "" ? "modal-dialog" : `modal-dialog ${className}`,
        attributes: { "aria-labelledby": titleId },
        children: [body, footer]
    });
    document.body.append(dialog);

    dialog.addEventListener("close", () => dialog.remove(), {
        once: true
    });

    dialog.showModal();
    const focusTarget = initialFocus ?? dialog.querySelector("button, input, textarea, select");
    if (focusTarget instanceof HTMLElement) {
        focusTarget.focus();
    }

    return {
        /** 关闭当前弹窗 */
        close() {
            dialog.close();
        },

        /**
         * 更新弹窗正文，保留标题和页脚
         * @param {Node} nextContent 新的正文节点
         */
        setContent(nextContent) {
            body.replaceChildren(heading, nextContent);
        },

        /**
         * 在已有页脚按钮前按顺序插入操作按钮
         * @param {...HTMLButtonElement} buttons 要插入的按钮
         */
        prependFooterButtons(...buttons) {
            footer.prepend(...buttons);
        }
    };
}