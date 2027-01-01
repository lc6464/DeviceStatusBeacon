/** @import { ModalDialog } from "../components/modal-dialog.js" */

import { showConfirmDialog } from "../components/confirm-dialog.js";
import { formatLocalDateTimeInput } from "../components/date-time.js";
import {
    createButton, createElement, createEntityIdentity, createLabel, createNotice, createTime
} from "../components/dom.js";
import { openModalDialog } from "../components/modal-dialog.js";
import { getErrorMessage, hasContentType, readProblemMessage } from "../components/problem-details.js";

const logIdPlaceholder = "-1";
const deviceNamePlaceholder = "DeviceNamePlaceholder";
const userNamePlaceholder = "UserNamePlaceholder";

/**
 * @typedef {object} LogManagement 日志管理配置
 * @property {number} maxReportedAddresses 单次上报的最大地址数量
 * @property {number} maxMessageLength 提交消息的最大长度
 * @property {string} createLogUrlTemplate 模拟提交地址模板
 * @property {string} updateMessageUrlTemplate 修改消息地址模板
 * @property {string} deleteLogUrlTemplate 删除日志地址模板
 * @property {string} requestVerificationToken 写操作使用的防伪令牌
 */

/**
 * @typedef {object} LogOptions 日志页面配置
 * @property {{minlength: number, maxlength: number, pattern: string, title: string}} deviceNameAttributes 设备名称输入规则
 * @property {string} logDetailsUrlTemplate 日志详情地址模板
 * @property {string} deviceDetailsUrlTemplate 设备详情地址模板
 * @property {string|null} userDetailsUrlTemplate 用户详情地址模板，仅管理员可用
 * @property {LogManagement|null} management 日志管理配置，只读用户为 null
 */

/**
 * @typedef {object} OnlineLogDetails 日志详情弹窗使用的接口字段
 * @property {string} deviceName 设备名称
 * @property {string|null} deviceDisplayName 设备显示名称
 * @property {string} logTime 日志时间
 * @property {string[]} reportedAddresses 完整上报地址列表
 * @property {string|null} reporterRemoteAddress 上报来源地址
 * @property {"Device"|"User"|"ApiCredential"|"Unknown"} submitterKind 日志提交主体类型
 * @property {string|null} submittedByUserName 代提交用户名
 * @property {string|null} submittedByUserDisplayName 代提交用户显示名称
 * @property {string|null} message 提交消息
 */

/** @typedef {(message: string|null) => void} MessageUpdated 更新列表及详情中的消息，清空时传入 null */

/** @type {LogOptions} */
const { deviceNameAttributes, logDetailsUrlTemplate, deviceDetailsUrlTemplate, userDetailsUrlTemplate, management } =
    JSON.parse(document.getElementById("log-options").textContent);

const deviceFilter = /** @type {HTMLInputElement} */ (document.getElementById("log-device-filter"));
const exactFilter = /** @type {HTMLInputElement} */ (deviceFilter.form.elements.namedItem("exact"));

// 普通搜索允许名称片段，只有精确匹配时才应用完整设备名称规则
exactFilter.addEventListener("change", () => {
    deviceFilter.placeholder = exactFilter.checked ? "精确设备名称" : "设备名称或显示名称";
    if (exactFilter.checked) {
        deviceFilter.pattern = deviceNameAttributes.pattern;
        deviceFilter.title = deviceNameAttributes.title;
    } else {
        deviceFilter.removeAttribute("pattern");
        deviceFilter.removeAttribute("title");
    }
});

bindTimeFilter("from");
bindTimeFilter("to");

if (management != null) {
    document.getElementById("simulate-log").addEventListener("click", openSimulatedLogDialog);
}

// 从详情按钮读取字符串编号，避免将长整型日志 ID 转为 JavaScript 数字
for (const button of document.querySelectorAll("#log-list article>button")) {
    button.addEventListener("click", () => {
        void openLogDetails(/** @type {HTMLButtonElement} */(button));
    });
}

/**
 * 在本地时间控件与用于提交的 UTC 隐藏字段之间同步筛选时间
 * @param {"from"|"to"} name 查询参数名
 */
function bindTimeFilter(name) {
    const input = /** @type {HTMLInputElement} */ (document.getElementById(`log-${name}-filter`));
    const parameter = /** @type {HTMLInputElement} */ (input.form.elements.namedItem(name));
    if (parameter.value !== "") {
        input.value = formatLocalDateTimeInput(new Date(parameter.value));
    }

    input.addEventListener("input", () => {
        input.setCustomValidity("");
        if (input.value === "") {
            parameter.value = "";
            return;
        }

        const date = new Date(input.value);
        // 转回本地文本后比较，拒绝夏令时切换期间被 Date 自动调整的无效时间
        if (Number.isNaN(date.getTime()) || formatLocalDateTimeInput(date) !== input.value) {
            input.setCustomValidity("所选时间在当前时区无效。");
            return;
        }
        parameter.value = date.toISOString();
    });
}

/** 打开模拟提交日志的弹窗 */
function openSimulatedLogDialog() {
    const deviceNameInput = createElement("input", {
        id: "simulated-log-device-name",
        className: "field__input",
        attributes: {
            ...deviceNameAttributes,
            placeholder: "设备名称"
        }
    });

    const addressesInput = createElement("textarea", {
        id: "simulated-log-addresses",
        className: "field__input",
        attributes: {
            rows: 4,
            placeholder: `最多 ${management.maxReportedAddresses} 个，逗号或换行分隔\n192.168.1.10, 10.0.0.5`
        }
    });

    const messageInput = createElement("textarea", {
        id: "simulated-log-message",
        className: "field__input",
        attributes: {
            rows: 4,
            maxlength: management.maxMessageLength,
            placeholder: "可选"
        }
    });

    const errorElement = createElement("div", { attributes: { role: "alert" } });
    const cancelButton = createButton({ text: "取消", className: "button button--secondary" }, () => modal.close());
    const submitButton = createButton({ text: "提交", className: "button button--primary" }, () => {
        void submitSimulatedLog({
            deviceNameInput,
            addressesInput,
            messageInput,
            errorElement,
            cancelButton,
            submitButton
        });
    });

    const modal = openModalDialog({
        title: "模拟提交日志",
        content: createElement("div", {
            className: "simulated-log-editor",
            children: [
                createField("设备名称", deviceNameInput),
                createField("IP 地址列表", addressesInput),
                createField("提交消息", messageInput),
                errorElement
            ]
        }),
        footerButtons: [cancelButton, submitButton],
        initialFocus: deviceNameInput
    });
}

/**
 * 校验并提交模拟日志，失败时保留输入供重试
 * @param {object} controls 模拟提交表单控件
 * @param {HTMLInputElement} controls.deviceNameInput 设备名称
 * @param {HTMLTextAreaElement} controls.addressesInput 上报地址列表
 * @param {HTMLTextAreaElement} controls.messageInput 可选消息
 * @param {HTMLDivElement} controls.errorElement 错误提示
 * @param {HTMLButtonElement} controls.cancelButton 取消按钮
 * @param {HTMLButtonElement} controls.submitButton 提交按钮
 * @returns {Promise<void>} 提交处理结束后完成
 */
async function submitSimulatedLog({
    deviceNameInput,
    addressesInput,
    messageInput,
    errorElement,
    cancelButton,
    submitButton
}) {
    errorElement.textContent = "";

    const submitFailureMessage = "未能确认提交结果，请刷新日志列表后核对。";
    const deviceName = deviceNameInput.value.trim();
    const addressList = parseAddressList(addressesInput.value);
    const reportedAddresses = addressList.addresses;
    const message = messageInput.value.trim();

    if (deviceName === "") {
        errorElement.textContent = "请填写设备名称。";
        return;
    }

    // 将去除首尾空白后的名称写回输入框，让浏览器按实际提交值校验格式
    deviceNameInput.value = deviceName;
    if (deviceNameInput.validity.patternMismatch) {
        errorElement.textContent = deviceNameInput.title;
        return;
    }

    if (reportedAddresses.length === 0) {
        errorElement.textContent = "请至少填写 1 个 IP 地址。";
        return;
    }

    if (addressList.hasEmptyAddress) {
        errorElement.textContent = "地址列表存在空项，请移除连续或首尾的逗号。";
        return;
    }

    if (reportedAddresses.length > management.maxReportedAddresses) {
        errorElement.textContent = `上报地址不能超过 ${management.maxReportedAddresses} 个。`;
        return;
    }

    setButtonsDisabled([cancelButton, submitButton], true);
    try {
        const createLogUrl = createTemplateUrl(management.createLogUrlTemplate, deviceNamePlaceholder, deviceName);
        const response = await fetch(createLogUrl, {
            method: "POST",
            headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
                RequestVerificationToken: management.requestVerificationToken
            },
            credentials: "same-origin",
            body: JSON.stringify({
                reportedAddresses,
                message: message === "" ? null : message
            })
        });

        // 确认收到日志创建结果，避免将重定向后的登录页视为提交成功
        if (response.status !== 201 || !hasContentType(response, "application/json")) {
            throw new Error(await readProblemMessage(response, submitFailureMessage));
        }

        const result = await response.json();
        if (result?.onlineLogId == null) {
            throw new Error(submitFailureMessage);
        }

        window.location.reload();
    } catch (error) {
        errorElement.textContent = getErrorMessage(error, submitFailureMessage);
        setButtonsDisabled([cancelButton, submitButton], false);
    }
}

/**
 * 创建带有关联标签的输入区域
 * @param {string} label 标签文字
 * @param {HTMLInputElement|HTMLTextAreaElement} input 输入控件
 * @returns {HTMLDivElement} 表单字段
 */
function createField(label, input) {
    return createElement("div", {
        className: "field",
        children: [createLabel(input, { text: label }), input]
    });
}

/**
 * 按逗号和换行拆分地址，跳过空白行并保留逗号间的空项
 * @param {string} value 地址列表原文
 * @returns {{addresses: string[], hasEmptyAddress: boolean}} 地址列表及是否存在空项
 */
function parseAddressList(value) {
    const normalizedValue = value.trim();
    if (normalizedValue === "") {
        return {
            addresses: [],
            hasEmptyAddress: false
        };
    }

    const addresses = normalizedValue
        .split(/[,，]/)
        .flatMap(part => {
            const addresses = part.split(/\r\n|\r|\n/)
                .map(address => address.trim())
                .filter(address => address !== "");
            return addresses.length === 0 ? [""] : addresses;
        });

    return {
        addresses,
        hasEmptyAddress: addresses.some(address => address === "")
    };
}

/**
 * 打开日志详情弹窗并加载所选日志
 * @param {HTMLButtonElement} sourceButton 打开详情的列表按钮
 * @returns {Promise<void>} 详情或错误提示展示后完成
 */
async function openLogDetails(sourceButton) {
    const logId = sourceButton.value;
    const modal = openLoadingLogDetailsDialog(logId);

    // 读取期间禁用来源按钮，避免重复打开同一条日志
    sourceButton.disabled = true;
    try {
        const detailsUrl = createTemplateUrl(logDetailsUrlTemplate, logIdPlaceholder, logId);
        const onlineLog = await fetchOnlineLog(detailsUrl);
        updateLogDetailsDialog(modal, onlineLog, sourceButton);
    } catch (error) {
        showLogDetailsError(modal, getErrorMessage(error, "未能读取日志详情，请稍后重试。"));
    } finally {
        sourceButton.disabled = false;
    }
}

/**
 * 请求日志详情并校验响应类型
 * @param {string} detailsUrl 日志详情接口地址
 * @returns {Promise<OnlineLogDetails>} 服务端返回的日志详情
 */
async function fetchOnlineLog(detailsUrl) {
    const response = await fetch(detailsUrl, {
        headers: {
            Accept: "application/json"
        },
        credentials: "same-origin"
    });

    if (!response.ok || !hasContentType(response, "application/json")) {
        throw new Error(await readProblemMessage(response, "未能读取日志详情。"));
    }

    return await response.json();
}

/**
 * 创建显示加载状态的日志详情弹窗
 * @param {string} logId 从列表按钮读取的十进制日志 ID
 * @returns {ModalDialog} 日志详情弹窗
 */
function openLoadingLogDetailsDialog(logId) {
    const closeButton = createButton({ text: "关闭", className: "button button--secondary" }, () => modal.close());
    const modal = openModalDialog({
        title: `日志 ${logId}`,
        content: createElement("div", {
            className: "empty-state empty-state--left",
            text: "正在加载日志详情",
            attributes: { role: "status" }
        }),
        footerButtons: [closeButton],
        className: "modal-dialog--wide"
    });

    return modal;
}

/**
 * 显示日志详情和可用的管理操作，修改消息后同步更新详情与列表
 * @param {ModalDialog} modal 日志详情弹窗
 * @param {OnlineLogDetails} onlineLog 当前日志详情
 * @param {HTMLButtonElement} sourceButton 打开详情的列表按钮
 */
function updateLogDetailsDialog(modal, onlineLog, sourceButton) {
    modal.setContent(createLogDetailsContent(onlineLog, sourceButton.value));

    if (management != null) {
        const editButton = createButton({ text: "修改消息", className: "button button--secondary" }, () => {
            openEditMessageDialog(sourceButton.value, onlineLog, updatedMessage => {
                onlineLog.message = updatedMessage;
                modal.setContent(createLogDetailsContent(onlineLog, sourceButton.value));
                sourceButton.closest("article").querySelector(".log-message dd").textContent = updatedMessage ?? "暂无消息";
            });
        });

        const deleteButton = createButton({ text: "删除日志", className: "button button--danger" }, () => {
            void confirmAndDeleteLog(sourceButton, modal);
        });

        // 将管理操作插入关闭按钮之前，保留加载期间获得焦点的关闭按钮
        modal.prependFooterButtons(deleteButton, editButton);
    }
}

/**
 * 在详情弹窗中显示加载错误
 * @param {ModalDialog} modal 日志详情弹窗
 * @param {string} message 错误说明
 */
function showLogDetailsError(modal, message) {
    modal.setContent(createNotice("danger", { text: message }));
}

/**
 * 生成日志详情，仅为有权限的管理员提供提交用户链接
 * @param {OnlineLogDetails} onlineLog 当前日志详情
 * @param {string} logId 从列表按钮读取的十进制日志 ID
 * @returns {HTMLDivElement} 日志详情正文
 */
function createLogDetailsContent(onlineLog, logId) {
    const deviceUrl = createTemplateUrl(deviceDetailsUrlTemplate, deviceNamePlaceholder, onlineLog.deviceName);
    let userUrl = null;
    if (userDetailsUrlTemplate != null && onlineLog.submittedByUserName != null) {
        userUrl = createTemplateUrl(userDetailsUrlTemplate, userNamePlaceholder, onlineLog.submittedByUserName);
    }

    return createElement("div", {
        className: "log-details",
        children: [
            createDetailsGrid([
                ["日志 ID", logId, "code-text"],
                ["设备名称", createEntityIdentity(onlineLog.deviceName, onlineLog.deviceDisplayName, deviceUrl)],
                ["日志时间", createTime(onlineLog.logTime)],
                ["来源地址", onlineLog.reporterRemoteAddress ?? "未知", "code-text"],
                ["提交者", createSubmittedByElement(onlineLog, userUrl)],
                ["提交消息", onlineLog.message ?? "暂无消息"]
            ]),
            createElement("section", {
                children: [
                    createElement("h3", { text: "完整 IP 地址列表" }),
                    createAddressList(onlineLog.reportedAddresses)
                ]
            })
        ]
    });
}

/**
 * 按标签和值排列详情字段，时间和身份标识直接使用传入的节点
 * @param {[string, string|Node, string?][]} rows 字段名称、值和可选的值样式类名
 * @returns {HTMLDListElement} 详情列表
 */
function createDetailsGrid(rows) {
    const list = createElement("dl");

    for (const [label, value, valueClassName] of rows) {
        const content = value instanceof Node ? { children: [value] } : { text: value };
        list.append(createElement("div", {
            children: [
                createElement("dt", { text: label }),
                createElement("dd", { className: valueClassName, ...content })
            ]
        }));
    }

    return list;
}

/**
 * 创建完整的上报地址列表
 * @param {string[]} addresses 上报地址
 * @returns {HTMLUListElement} 地址列表
 */
function createAddressList(addresses) {
    return createElement("ul", {
        children: addresses.map(address => createElement("li", {
            className: "code-text",
            text: address
        }))
    });
}

/**
 * 展示代提交用户，设备自身提交或用户已被删除时显示相应说明
 * @param {OnlineLogDetails} onlineLog 当前日志详情
 * @param {string|null} userUrl 可访问的用户详情地址
 * @returns {HTMLElement} 提交人标识或说明
 */
function createSubmittedByElement(onlineLog, userUrl) {
    const { submitterKind: kind, submittedByUserName: userName, submittedByUserDisplayName: displayName } = onlineLog;

    // 为存在的用户创建身份标识
    if (userName != null) {
        return createEntityIdentity(userName, displayName, userUrl);
    }

    // 设备自身提交或用户已被删除时显示说明
    let text;
    switch (kind) {
        case "Device":
            text = "设备自身";
            break;
        case "ApiCredential":
            text = "API 凭据代提交，所属用户已被删除";
            break;
        case "User":
            text = "交互式用户代提交，该用户已被删除";
            break;
        default:
            text = "未知";
    }
    return createElement("span", {
        className: "subtext",
        text
    });
}

/**
 * 打开消息编辑弹窗并回填当前消息
 * @param {string} logId 从列表按钮读取的十进制日志 ID
 * @param {OnlineLogDetails} onlineLog 当前日志详情
 * @param {MessageUpdated} onUpdated 保存成功后更新详情及列表
 */
function openEditMessageDialog(logId, onlineLog, onUpdated) {
    const originalMessage = onlineLog.message ?? "";
    const textarea = createElement("textarea", {
        id: "log-message-editor-input",
        className: "field__input",
        attributes: {
            rows: 5,
            maxlength: management.maxMessageLength,
            placeholder: originalMessage === "" ? "留空将删除消息" : originalMessage
        }
    });
    textarea.value = originalMessage;

    const errorElement = createElement("div", { attributes: { role: "alert" } });
    const cancelButton = createButton({ text: "取消", className: "button button--secondary" }, () => modal.close());
    const saveButton = createButton({ text: "保存", className: "button button--primary" }, () => {
        void saveMessage(logId, textarea.value, {
            saveButton,
            cancelButton,
            errorElement,
            modal,
            onUpdated
        });
    });

    const modal = openModalDialog({
        title: `修改日志 ${logId} 的消息`,
        content: createElement("div", {
            className: "log-message-editor",
            children: [
                createLabel(textarea, { text: "提交消息" }),
                textarea,
                createElement("p", { text: "留空保存时将删除该日志的消息。" }),
                errorElement
            ]
        }),
        footerButtons: [cancelButton, saveButton],
        initialFocus: textarea
    });
}

/**
 * 保存日志消息，空白输入按清空处理，失败时恢复按钮供重试
 * @param {string} logId 从列表按钮读取的十进制日志 ID
 * @param {string} value 消息输入原文
 * @param {object} editor 消息编辑弹窗控件及回调
 * @param {HTMLButtonElement} editor.saveButton 保存按钮
 * @param {HTMLButtonElement} editor.cancelButton 取消按钮
 * @param {HTMLDivElement} editor.errorElement 错误提示
 * @param {ModalDialog} editor.modal 消息编辑弹窗
 * @param {MessageUpdated} editor.onUpdated 更新成功后的回调
 * @returns {Promise<void>} 保存处理结束后完成
 */
async function saveMessage(logId, value, { saveButton, cancelButton, errorElement, modal, onUpdated }) {
    const trimmedMessage = value.trim();
    const nextMessage = trimmedMessage === "" ? null : trimmedMessage;
    setButtonsDisabled([saveButton, cancelButton], true);
    errorElement.textContent = "";

    try {
        const updateMessageUrl = createTemplateUrl(management.updateMessageUrlTemplate, logIdPlaceholder, logId);
        const response = await fetch(updateMessageUrl, {
            method: "PUT",
            headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
                RequestVerificationToken: management.requestVerificationToken
            },
            credentials: "same-origin",
            body: JSON.stringify({
                message: nextMessage
            })
        });

        if (response.status !== 204) {
            throw new Error(await readProblemMessage(response, "消息更新失败。"));
        }

        onUpdated(nextMessage);
        modal.close();
    } catch (error) {
        errorElement.textContent = getErrorMessage(error, "未能确认消息更新结果，请刷新后核对。");
        setButtonsDisabled([saveButton, cancelButton], false);
    }
}

/**
 * 确认后删除日志并移除对应的列表项
 * @param {HTMLButtonElement} sourceButton 打开详情的列表按钮
 * @param {ModalDialog} detailsModal 日志详情弹窗
 * @returns {Promise<void>} 取消或删除处理结束后完成
 */
async function confirmAndDeleteLog(sourceButton, detailsModal) {
    const logId = sourceButton.value;
    const result = await showConfirmDialog({
        title: "删除日志",
        message: `此操作会删除日志 ${logId}，并可能刷新设备的最新状态摘要。`,
        confirmButtonText: "删除",
        variant: "danger",
        confirmOnInputEnter: false
    });

    if (!result.confirmed) {
        return;
    }

    try {
        const deleteLogUrl = createTemplateUrl(management.deleteLogUrlTemplate, logIdPlaceholder, logId);
        const response = await fetch(deleteLogUrl, {
            method: "DELETE",
            headers: {
                Accept: "application/json",
                RequestVerificationToken: management.requestVerificationToken
            },
            credentials: "same-origin"
        });

        if (response.status !== 204) {
            throw new Error(await readProblemMessage(response, "日志删除失败。"));
        }

        sourceButton.closest("article").remove();
        detailsModal.close();
    } catch (error) {
        await showConfirmDialog({
            title: "日志删除失败",
            message: getErrorMessage(error, "未能确认删除结果，请刷新日志列表后核对。"),
            confirmButtonText: "知道了",
            hideCancel: true
        });
    }
}

/**
 * 统一设置弹窗按钮的禁用状态
 * @param {HTMLButtonElement[]} buttons 需要更新的按钮
 * @param {boolean} disabled 是否禁用
 */
function setButtonsDisabled(buttons, disabled) {
    for (const button of buttons) {
        button.disabled = disabled;
    }
}

/**
 * 替换最后一个匹配的路径段，保留应用子目录中的同名路径段
 * @param {string} template 服务端生成的地址模板
 * @param {string} placeholder 路径占位符
 * @param {string} value 未编码的路径参数
 * @returns {string} 已填入路径参数的地址
 */
function createTemplateUrl(template, placeholder, value) {
    const segments = template.split("/");
    const index = segments.lastIndexOf(placeholder);
    if (index < 0) {
        throw new Error("无法生成请求地址。");
    }

    segments[index] = encodeURIComponent(value);
    return segments.join("/");
}