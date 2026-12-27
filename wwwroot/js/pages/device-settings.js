import { showConfirmDialog } from "../components/confirm-dialog.js";

// 拦截需要确认的表单提交，确认完成后再恢复原有提交流程
const confirmationForms = /** @type {NodeListOf<HTMLFormElement>} */ (document.querySelectorAll("form[data-confirm-form]"));
for (const form of confirmationForms) {
    form.addEventListener("submit", event => {
        if (form.dataset.submitInProgress === "true") {
            // 放行已经确认的表单，requestSubmit 会再次触发 submit 事件
            return;
        }

        if (form.dataset.confirmInProgress === "true") {
            // 弹窗尚未结束时忽略重复提交，避免同时打开多个确认框
            event.preventDefault();
            return;
        }

        if (!form.checkValidity()) {
            event.preventDefault();
            form.reportValidity();
            return;
        }

        event.preventDefault();
        form.dataset.confirmInProgress = "true";
        void confirmAndSubmit(form).finally(() => {
            // 取消确认或处理失败后允许重新操作
            if (form.dataset.submitInProgress !== "true") {
                delete form.dataset.confirmInProgress;
            }
        });
    });
}

/**
 * 请求用户确认设备操作，确认通过后重新提交表单
 * @param {HTMLFormElement} form 当前操作对应的表单
 * @returns {Promise<void>} 取消确认或重新提交表单后完成
 */
async function confirmAndSubmit(form) {
    // 检查设备是否允许删除，无法删除时直接展示原因
    const isDeleteDevice = form.matches("[data-delete-device-form]");
    if (isDeleteDevice && form.dataset.canDelete !== "true") {
        await showConfirmDialog({
            title: "暂不能删除设备",
            message: form.dataset.deleteBlockingMessage || "当前设备不符合删除条件。",
            confirmButtonText: "知道了",
            hideCancel: true
        });
        return;
    }

    const firstConfirmation = await showConfirmDialog({
        title: form.dataset.confirmTitle,
        message: form.dataset.confirmMessage,
        confirmButtonText: form.dataset.confirmButtonText,
        variant: form.dataset.confirmVariant
    });
    if (!firstConfirmation.confirmed) {
        return;
    }

    // 删除设备前要求再次输入完整设备名称
    if (isDeleteDevice) {
        const deviceName = form.dataset.deviceName;
        const deleteConfirmation = await showConfirmDialog({
            title: "输入设备名称确认删除",
            message: "请输入完整设备名称以继续删除。",
            confirmButtonText: "删除设备",
            variant: "danger",
            input: {
                label: "设备名称",
                placeholder: deviceName,
                expectedValue: deviceName,
                mismatchMessage: "输入的设备名称与当前设备不一致。"
            }
        });

        if (!deleteConfirmation.confirmed) {
            return;
        }

        // 将已确认的设备名称随原表单提交，页面负责输出对应隐藏字段
        const confirmationInput = /** @type {HTMLInputElement} */ (form.querySelector("[data-delete-confirmation-input]"));
        confirmationInput.value = deleteConfirmation.inputValue;
    }

    form.dataset.submitInProgress = "true";
    disableFormButtons(form);
    form.requestSubmit();
}

/**
 * 确认完成后禁用当前表单按钮，避免重复操作
 * @param {HTMLFormElement} form 当前操作对应的表单
 */
function disableFormButtons(form) {
    for (const button of form.querySelectorAll("button")) {
        button.disabled = true;
        button.setAttribute("aria-disabled", "true");
    }
}