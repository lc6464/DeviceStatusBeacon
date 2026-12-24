import { formatLocalDateTime, parseDateTimeWithOffset } from "./date-time.js";

/**
 * @typedef {object} ElementOptions 元素创建选项
 * @property {string} [id] 元素 ID
 * @property {string} [className] 样式类名
 * @property {string|number} [text] 元素文本
 * @property {Record<string, string|number|boolean|null|undefined>} [attributes] 布尔值控制属性是否存在，ARIA 值使用字符串
 * @property {(Node|null|undefined)[]} [children] 按显示顺序排列的子节点，跳过空值
 */

/**
 * 创建 HTML 元素，先写入纯文本，再按顺序追加子节点
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tagName 元素标签名
 * @param {ElementOptions} [options] 元素选项
 * @returns {HTMLElementTagNameMap[K]} 新建的元素
 */
export function createElement(tagName, { id, className, text, attributes, children = [] } = {}) {
    // 创建元素并设置 ID、类名和文本内容
    const element = document.createElement(tagName);
    if (id != null && id !== "") {
        element.id = id;
    }
    if (className != null && className !== "") {
        element.className = className;
    }
    if (text != null) {
        element.textContent = String(text);
    }

    // 设置属性，布尔值控制属性是否存在，null 和 undefined 被忽略
    if (attributes != null) {
        for (const [name, value] of Object.entries(attributes)) {
            if (typeof value === "boolean") {
                element.toggleAttribute(name, value);
            } else if (value != null) {
                element.setAttribute(name, String(value));
            }
        }
    }

    // 追加子节点，跳过空值
    for (const child of children) {
        if (child != null) {
            element.append(child);
        }
    }

    return element;
}

/**
 * 创建按浏览器时区显示的时间元素
 * @param {string} dateTime 带时区的 ISO 8601 日期时间
 * @param {import("./date-time.js").DateTimeFormat} [format] 紧凑格式省略年份和秒，悬停时显示完整时间
 * @returns {HTMLTimeElement} 保留原始时间值的时间元素
 */
export function createTime(dateTime, format = "full") {
    const date = parseDateTimeWithOffset(dateTime);
    return createElement("time", {
        text: date == null ? dateTime : formatLocalDateTime(date, format),
        attributes: {
            datetime: dateTime,
            title: date != null && format === "compact" ? formatLocalDateTime(date) : undefined
        }
    });
}

/**
 * 创建按钮并按需绑定点击事件
 * @param {ElementOptions & {type?: "button"|"submit"|"reset"}} [options] 按钮选项，type 默认为 button，覆盖 attributes.type
 * @param {(event: MouseEvent) => void} [onClick] 点击时执行的操作
 * @returns {HTMLButtonElement} 新建的按钮
 */
export function createButton(options = {}, onClick) {
    const button = createElement("button", options);
    // 在通用属性写入后设置按钮类型，省略 type 时也保持非提交行为
    button.type = options.type ?? "button";
    if (onClick != null) {
        button.addEventListener("click", onClick);
    }
    return button;
}

/**
 * 创建关联到指定控件的表单标签
 * @param {HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement} control 已设置 ID 的控件
 * @param {ElementOptions} [options] 标签选项，控件 ID 优先于 attributes.for
 * @returns {HTMLLabelElement} 表单标签
 */
export function createLabel(control, options) {
    const label = createElement("label", options);
    label.classList.add("field__label");
    label.htmlFor = control.id;
    return label;
}

/**
 * 创建设备或用户的名称标识
 * @param {string} name 设备名称或用户名
 * @param {string|null} [displayName] 显示名称
 * @param {string|null} [href] 详情地址，省略时仅显示文本
 * @returns {HTMLDivElement} 包含显示名称和名称的容器
 */
export function createEntityIdentity(name, displayName, href) {
    const identity = createElement("div", { className: "entity-identity" });
    if (displayName != null && displayName !== "") {
        identity.append(createElement("span", { className: "entity-identity__display", text: displayName }));
    }
    identity.append(href == null
        ? createElement("span", { className: "entity-identity__name", text: name })
        : createElement("a", { className: "entity-identity__name entity-identity__link", text: name, attributes: { href } }));
    return identity;
}

/**
 * 创建操作结果提示
 * @param {"success"|"danger"} variant 提示类型
 * @param {ElementOptions} options 提示内容和样式
 * @returns {HTMLDivElement} 提示框
 */
export function createNotice(variant, options) {
    const notice = createElement("div", options);
    notice.classList.add("notice", `notice--${variant}`);
    return notice;
}