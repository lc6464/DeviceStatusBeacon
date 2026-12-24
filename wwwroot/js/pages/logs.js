import { formatLocalDateTimeInput } from "../components/date-time.js";
import { getErrorMessage, hasContentType, readProblemMessage } from "../components/problem-details.js";
import { showConfirmDialog } from "../components/confirm-dialog.js";
import {
    createButton, createElement, createEntityIdentity, createLabel, createNotice, createTime
} from "../components/dom.js";
import { openModalDialog } from "../components/modal-dialog.js";

const logIdPlaceholder = "-1";
const deviceNamePlaceholder = "DeviceNamePlaceholder";
const userNamePlaceholder = "UserNamePlaceholder";

/**
 * @typedef {object} LogManagement 日志管理配置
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

// 创建模拟提交表单，校验通过后由内部 API 记录日志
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
            placeholder: "最多 16 个，逗号或换行分隔\n192.168.1.10, 10.0.0.5"
        }
    });

    const messageInput = createElement("textarea", {
        id: "simulated-log-message",
        className: "field__input",
        attributes: {
            rows: 4,
            maxlength: 256,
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

// 读取并校验用户输入，提交失败时保留弹窗内容供修改和重试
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

    if (reportedAddresses.length > 16) {
        errorElement.textContent = "上报地址不能超过 16 个。";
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
        if (response.status !== 200 || !hasContentType(response, "application/json")) {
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

function createField(label, input) {
    return createElement("div", {
        className: "field",
        children: [createLabel(input, { text: label }), input]
    });
}

// 逗号之间允许换行和空白行，但保留空的逗号分段，避免静默忽略漏填的地址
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

// 先打开加载占位，再读取日志详情
// 读取期间禁用来源按钮，避免重复打开
async function openLogDetails(sourceButton) {
    const logId = sourceButton.value;
    const modal = openLoadingLogDetailsDialog(logId);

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

// 渲染日志详情和可用的管理操作，修改消息后同步更新详情与列表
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

function showLogDetailsError(modal, message) {
    modal.setContent(createNotice("danger", { text: message }));
}

// 详情字段按后端契约读取
// 提交用户可能不存在，且用户详情链接仅对管理员显示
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

// 普通值写入文本，时间和身份标识直接使用调用方提供的节点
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

function createAddressList(addresses) {
    return createElement("ul", {
        children: addresses.map(address => createElement("li", {
            className: "code-text",
            text: address
        }))
    });
}

// 设备自身提交和提交用户已被删除时都没有用户信息，使用统一说明
function createSubmittedByElement(onlineLog, userUrl) {
    const userName = onlineLog.submittedByUserName;
    const displayName = onlineLog.submittedByUserDisplayName;

    if (userName == null) {
        return createElement("span", {
            className: "subtext",
            text: "提交者为设备自身或提交用户已不存在"
        });
    }

    return createEntityIdentity(userName, displayName, userUrl);
}

function openEditMessageDialog(logId, onlineLog, onUpdated) {
    const originalMessage = onlineLog.message ?? "";
    const textarea = createElement("textarea", {
        id: "log-message-editor-input",
        className: "field__input",
        attributes: {
            rows: 5,
            maxlength: 256,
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

// 空白输入按清空消息提交，成功后同步列表与详情，失败时恢复按钮供重试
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

function setButtonsDisabled(buttons, disabled) {
    for (const button of buttons) {
        button.disabled = disabled;
    }
}

// 只替换最后一个与占位符匹配的路径段，保留应用子目录中的同名路径段
function createTemplateUrl(template, placeholder, value) {
    const segments = template.split("/");
    const index = segments.lastIndexOf(placeholder);
    if (index < 0) {
        throw new Error("无法生成请求地址。");
    }

    segments[index] = encodeURIComponent(value);
    return segments.join("/");
}