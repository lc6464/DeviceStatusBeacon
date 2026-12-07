import { showConfirmDialog } from "../components/confirm-dialog.js";

// 拦截需要确认的表单提交，确认完成后再恢复原有提交流程
for (const form of document.querySelectorAll("form[data-confirm-form]")) {
    form.addEventListener("submit", event => {
        if (form.dataset.submitInProgress === "true") {
            // requestSubmit 会再次触发 submit，这次直接放行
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

// 删除设备先检查页面给出的可删除状态，再完成操作确认和名称确认
async function confirmAndSubmit(form) {
    const isDeleteDevice = form.matches("[data-delete-device-form]");
    if (isDeleteDevice && form.dataset.canBeDelete !== "true") {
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
        const confirmationInput = form.querySelector("[data-delete-confirmation-input]");
        confirmationInput.value = deleteConfirmation.inputValue;
    }

    form.dataset.submitInProgress = "true";
    disableFormButtons(form);
    form.requestSubmit();
}

// 确认完成后禁用当前表单按钮，避免重复操作
function disableFormButtons(form) {
    for (const button of form.querySelectorAll("button")) {
        button.disabled = true;
        button.setAttribute("aria-disabled", "true");
    }
}