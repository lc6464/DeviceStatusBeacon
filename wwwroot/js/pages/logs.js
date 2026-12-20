import { getErrorMessage, hasContentType, readProblemMessage } from "../components/problem-details.js";
import { showConfirmDialog } from "../components/confirm-dialog.js";
import { createElement, openModalDialog } from "../components/modal-dialog.js";

const logIdPlaceholder = "-1";
const deviceNamePlaceholder = "DeviceNamePlaceholder";
const userNamePlaceholder = "UserNamePlaceholder";
const identityNamePattern = /^[A-Za-z\d][A-Za-z\d_\-]{2,62}[A-Za-z\d]$/;
const identityNameTitle = "设备名称长度为 4 到 64 个字符，只能包含字母、数字、下划线和连字符，且首尾必须是字母或数字。";
// 日志详情和消息修改后的重新渲染共用同一个时间格式化器
const dateTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
});
const root = document.querySelector("[data-log-details-root]");

if (root instanceof HTMLElement) {
    const deviceDetailsUrlTemplate = root.dataset.deviceDetailsUrlTemplate;
    const userDetailsUrlTemplate = root.dataset.userDetailsUrlTemplate;
    const requestVerificationToken = root.dataset.requestVerificationToken;
    const canManageLogs = root.dataset.canManageLogs === "true";
    const canViewUsers = root.dataset.canViewUsers === "true";
    const simulatedLogButton = root.querySelector("[data-simulated-log-button]");
    const deviceFilter = document.getElementById("log-device-filter");
    const exactFilter = document.getElementById("log-exact-filter");

    if (deviceFilter instanceof HTMLInputElement && exactFilter instanceof HTMLInputElement) {
        // 普通搜索允许名称片段，只有精确匹配时才应用完整设备名称规则
        exactFilter.addEventListener("change", () => {
            deviceFilter.placeholder = exactFilter.checked ? "精确设备名称" : "设备名称或显示名称";
            if (exactFilter.checked) {
                deviceFilter.pattern = identityNamePattern.source;
                deviceFilter.title = identityNameTitle;
            } else {
                deviceFilter.removeAttribute("pattern");
                deviceFilter.removeAttribute("title");
            }
        });
    }

    for (const input of root.querySelectorAll("[data-log-time-filter]")) {
        // 可见控件显示本地时间，对应隐藏字段保存实际提交的 UTC 参数
        const parameter = document.getElementById(input.dataset.logTimeFilter);
        if (!(input instanceof HTMLInputElement) || !(parameter instanceof HTMLInputElement)) {
            continue;
        }

        if (parameter.value) {
            const date = new Date(parameter.value);
            const localTime = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
            input.value = localTime.toISOString().slice(0, 16);
        }

        input.addEventListener("input", () => {
            input.setCustomValidity("");
            if (!input.value) {
                parameter.value = "";
                return;
            }

            const date = new Date(input.value);
            const localTime = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
            // 转回本地文本后比较，拒绝夏令时切换期间被 Date 自动调整的无效时间
            if (Number.isNaN(date.getTime()) || localTime.toISOString().slice(0, 16) !== input.value) {
                input.setCustomValidity("所选时间在当前时区无效。");
                return;
            }
            parameter.value = date.toISOString();
        });
    }

    if (canManageLogs) {
        simulatedLogButton.addEventListener("click", () => {
            openSimulatedLogDialog(root.dataset.createLogUrlTemplate, requestVerificationToken);
        });
    }

    // 使用按钮上的字符串 ID 生成接口地址并显示日志编号，避免解析 JSON 数字时丢失精度
    for (const button of root.querySelectorAll("[data-log-id]")) {
        button.addEventListener("click", () => {
            void openLogDetails({
                logId: button.dataset.logId,
                logDetailsUrlTemplate: root.dataset.logDetailsUrlTemplate,
                updateMessageUrlTemplate: root.dataset.updateMessageUrlTemplate,
                deleteLogUrlTemplate: root.dataset.deleteLogUrlTemplate,
                deviceDetailsUrlTemplate,
                userDetailsUrlTemplate,
                requestVerificationToken,
                canManageLogs,
                canViewUsers,
                sourceButton: button
            });
        });
    }
}

// 创建模拟提交表单，校验通过后由内部 API 记录日志
function openSimulatedLogDialog(createLogUrlTemplate, requestVerificationToken) {
    const deviceNameInput = createElement("input", {
        className: "field__input",
        attributes: {
            id: "simulated-log-device-name",
            minlength: 4,
            maxlength: 64,
            pattern: identityNamePattern.source,
            placeholder: "设备名称",
            title: identityNameTitle
        }
    });

    const addressesInput = createElement("textarea", {
        className: "field__input simulated-log-editor__input",
        attributes: {
            id: "simulated-log-addresses",
            rows: 4,
            placeholder: "最多 16 个，逗号或换行分隔\n192.168.1.10, 10.0.0.5"
        }
    });

    const messageInput = createElement("textarea", {
        className: "field__input simulated-log-editor__input",
        attributes: {
            id: "simulated-log-message",
            rows: 4,
            maxlength: 256,
            placeholder: "可选"
        }
    });

    const errorElement = createElement("div", {
        className: "simulated-log-editor__error"
    });
    const cancelButton = createButton("取消", "button button--secondary");
    const submitButton = createButton("提交", "button button--primary");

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
        footer: createElement("div", {
            className: "modal-dialog__button-row",
            children: [cancelButton, submitButton]
        }),
        className: "simulated-log-editor-dialog",
        initialFocus: deviceNameInput
    });

    cancelButton.addEventListener("click", () => modal.close());
    submitButton.addEventListener("click", () => {
        void submitSimulatedLog(createLogUrlTemplate, requestVerificationToken, {
            deviceNameInput,
            addressesInput,
            messageInput,
            errorElement,
            cancelButton,
            submitButton
        });
    });
}

// 读取并校验用户输入，提交失败时保留弹窗内容供修改和重试
async function submitSimulatedLog(createLogUrlTemplate, requestVerificationToken, {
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
    const message = messageInput.value.trim() || null;

    if (!deviceName) {
        errorElement.textContent = "请填写设备名称。";
        return;
    }

    if (!identityNamePattern.test(deviceName)) {
        errorElement.textContent = identityNameTitle;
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
        const createLogUrl = createTemplateUrl(createLogUrlTemplate, deviceNamePlaceholder, deviceName);
        const response = await fetch(createLogUrl, {
            method: "POST",
            headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
                RequestVerificationToken: requestVerificationToken ?? ""
            },
            credentials: "same-origin",
            body: JSON.stringify({
                reportedAddresses,
                message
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
    const labelElement = createElement("label", {
        className: "field__label",
        text: label,
        attributes: {
            for: input.id
        }
    });

    return createElement("div", {
        className: "field",
        children: [labelElement, input]
    });
}

// 逗号之间允许换行和空白行，但保留空的逗号分段，避免静默忽略漏填的地址
function parseAddressList(value) {
    const normalizedValue = value.trim();
    if (!normalizedValue) {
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
        hasEmptyAddress: addresses.some(address => !address)
    };
}

// 先打开加载占位，再读取日志详情
// 读取期间禁用来源按钮，避免重复打开
async function openLogDetails(options) {
    const { sourceButton, logId, logDetailsUrlTemplate } = options;
    const modal = openLoadingLogDetailsDialog(logId);

    sourceButton.disabled = true;
    try {
        const detailsUrl = createTemplateUrl(logDetailsUrlTemplate, logIdPlaceholder, logId);
        const onlineLog = await fetchOnlineLog(detailsUrl);
        updateLogDetailsDialog(modal, onlineLog, options);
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
    const closeButton = createButton("关闭", "button button--secondary");
    let modal;

    closeButton.addEventListener("click", () => modal.close());

    modal = openModalDialog({
        title: `日志 ${logId}`,
        content: createElement("div", {
            className: "empty-state empty-state--left",
            text: "正在加载日志详情..."
        }),
        footer: createElement("div", {
            className: "modal-dialog__button-row",
            children: [closeButton]
        }),
        className: "modal-dialog--wide log-details-dialog"
    });

    return modal;
}

// 根据页面管理能力生成操作按钮，修改消息后沿用同一份配置刷新详情
function updateLogDetailsDialog(modal, onlineLog, options) {
    const { canManageLogs, sourceButton } = options;

    const closeButton = createButton("关闭", "button button--secondary");
    const footerChildren = [closeButton];

    if (canManageLogs) {
        const editButton = createButton("修改消息", "button button--secondary");
        const deleteButton = createButton("删除日志", "button button--danger");

        editButton.addEventListener("click", () => {
            openEditMessageDialog(options, onlineLog, updatedMessage => {
                onlineLog.message = updatedMessage;
                modal.setContent(createLogDetailsContent(onlineLog, options));
                updateLogListMessage(sourceButton, updatedMessage);
            });
        });

        deleteButton.addEventListener("click", () => {
            void confirmAndDeleteLog(options, modal);
        });

        footerChildren.unshift(deleteButton, editButton);
    }

    closeButton.addEventListener("click", () => modal.close());

    modal.setContent(createLogDetailsContent(onlineLog, options));
    modal.footerElement.replaceChildren(createElement("div", {
        className: "modal-dialog__button-row",
        children: footerChildren
    }));
}

function showLogDetailsError(modal, message) {
    modal.setContent(createElement("div", {
        className: "notice notice--danger",
        text: message
    }));
}

// 详情字段按后端契约读取
// 提交用户可能不存在，且用户详情链接仅对管理员显示
function createLogDetailsContent(onlineLog, { logId, canViewUsers, deviceDetailsUrlTemplate, userDetailsUrlTemplate }) {
    const deviceUrl = createTemplateUrl(deviceDetailsUrlTemplate, deviceNamePlaceholder, onlineLog.deviceName);
    let userUrl = null;
    if (canViewUsers && onlineLog.submittedByUserName != null) {
        userUrl = createTemplateUrl(userDetailsUrlTemplate, userNamePlaceholder, onlineLog.submittedByUserName);
    }

    return createElement("div", {
        className: "log-details",
        children: [
            createDetailsGrid([
                ["日志 ID", logId, "code-text"],
                ["设备名称", createEntityIdentity({
                    displayName: onlineLog.deviceDisplayName,
                    name: onlineLog.deviceName,
                    href: deviceUrl
                })],
                ["日志时间", dateTimeFormatter.format(new Date(onlineLog.logTime))],
                ["来源地址", onlineLog.reporterRemoteAddress ?? "未知", "code-text"],
                ["提交者", createSubmittedByElement(onlineLog, userUrl)],
                ["提交消息", onlineLog.message ?? "暂无消息"]
            ]),
            createElement("section", {
                className: "log-details__section",
                children: [
                    createElement("h3", {
                        className: "log-details__section-title",
                        text: "完整 IP 地址列表"
                    }),
                    createAddressList(onlineLog.reportedAddresses)
                ]
            })
        ]
    });
}

// 普通值写入文本，设备身份和提交者等复杂内容由调用方提供 DOM 节点
function createDetailsGrid(rows) {
    const list = createElement("dl", {
        className: "log-details__grid"
    });

    for (const [label, value, valueClassName] of rows) {
        const row = createElement("div", {
            className: "log-details__row",
            children: [
                createElement("dt", {
                    text: label
                })
            ]
        });

        const valueElement = createElement("dd", {
            className: valueClassName
        });

        if (value instanceof Node) {
            valueElement.append(value);
        } else {
            valueElement.textContent = value;
        }

        row.append(valueElement);
        list.append(row);
    }

    return list;
}

function createAddressList(addresses) {
    if (addresses.length === 0) {
        return createElement("div", {
            className: "empty-state empty-state--left",
            text: "暂无地址。"
        });
    }

    return createElement("ul", {
        className: "log-details__address-list",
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
            className: "log-details__muted",
            text: "提交者为设备自身或提交用户已不存在"
        });
    }

    return createEntityIdentity({
        displayName,
        name: userName,
        href: userUrl
    });
}

function createEntityIdentity({ displayName, name, href }) {
    const children = [];

    if (displayName != null) {
        children.push(createElement("span", {
            className: "entity-identity__display",
            text: displayName
        }));
    }

    if (href != null) {
        children.push(createElement("a", {
            className: "entity-identity__name entity-identity__link",
            text: name,
            attributes: {
                href
            }
        }));
    } else {
        children.push(createElement("span", {
            className: "entity-identity__name",
            text: name
        }));
    }

    return createElement("div", {
        className: "entity-identity",
        children
    });
}

function openEditMessageDialog(options, onlineLog, onUpdated) {
    const originalMessage = onlineLog.message ?? "";
    const textarea = createElement("textarea", {
        className: "field__input log-message-editor__input",
        attributes: {
            rows: 5,
            maxlength: 256,
            placeholder: originalMessage || "留空将删除消息"
        }
    });
    textarea.value = originalMessage;

    const errorElement = createElement("div", {
        className: "log-message-editor__error"
    });
    const cancelButton = createButton("取消", "button button--secondary");
    const saveButton = createButton("保存", "button button--primary");

    const modal = openModalDialog({
        title: `修改日志 ${options.logId} 的消息`,
        content: createElement("div", {
            className: "log-message-editor",
            children: [
                createElement("label", {
                    className: "field__label",
                    text: "提交消息",
                    attributes: {
                        for: "log-message-editor-input"
                    }
                }),
                textarea,
                createElement("p", {
                    className: "log-message-editor__hint",
                    text: "留空保存时将删除该日志的消息。"
                }),
                errorElement
            ]
        }),
        footer: createElement("div", {
            className: "modal-dialog__button-row",
            children: [cancelButton, saveButton]
        }),
        className: "log-message-editor-dialog",
        initialFocus: textarea
    });

    textarea.id = "log-message-editor-input";
    cancelButton.addEventListener("click", () => modal.close());
    saveButton.addEventListener("click", () => {
        void saveMessage(options, textarea.value, {
            saveButton,
            cancelButton,
            errorElement,
            modal,
            onUpdated
        });
    });
}

// 空白输入按清空消息提交，成功后同步列表与详情，失败时恢复按钮供重试
async function saveMessage(options, value, { saveButton, cancelButton, errorElement, modal, onUpdated }) {
    const { logId, updateMessageUrlTemplate, requestVerificationToken } = options;
    const nextMessage = value.trim() || null;
    setButtonsDisabled([saveButton, cancelButton], true);
    errorElement.textContent = "";

    try {
        const updateMessageUrl = createTemplateUrl(updateMessageUrlTemplate, logIdPlaceholder, logId);
        const response = await fetch(updateMessageUrl, {
            method: "PUT",
            headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
                RequestVerificationToken: requestVerificationToken ?? ""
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

async function confirmAndDeleteLog({ logId, deleteLogUrlTemplate, requestVerificationToken, sourceButton }, detailsModal) {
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
        const deleteLogUrl = createTemplateUrl(deleteLogUrlTemplate, logIdPlaceholder, logId);
        const response = await fetch(deleteLogUrl, {
            method: "DELETE",
            headers: {
                Accept: "application/json",
                RequestVerificationToken: requestVerificationToken ?? ""
            },
            credentials: "same-origin"
        });

        if (response.status !== 204) {
            throw new Error(await readProblemMessage(response, "日志删除失败。"));
        }

        sourceButton.closest("[data-log-item]")?.remove();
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

function updateLogListMessage(sourceButton, message) {
    const item = sourceButton.closest("[data-log-item]");
    const target = item?.querySelector("[data-log-message-value]");
    if (target) {
        target.textContent = message ?? "暂无消息";
    }
}

function createButton(text, className) {
    const button = createElement("button", {
        className,
        text
    });
    button.type = "button";
    return button;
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