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
 * 请求用户确认操作，确认通过后重新提交表单
 * @param {HTMLFormElement} form 当前操作对应的表单
 * @returns {Promise<void>} 取消确认或重新提交表单后完成
 */
async function confirmAndSubmit(form) {
    const result = await showConfirmDialog({
        title: form.dataset.confirmTitle,
        message: form.dataset.confirmMessage,
        confirmButtonText: form.dataset.confirmButtonText,
        variant: form.dataset.confirmVariant
    });

    if (!result.confirmed) {
        return;
    }

    // 删除用户前要求再次输入完整用户名
    if (form.matches("[data-delete-user-form]")) {
        const userName = form.dataset.userName;
        const deleteConfirmation = await showConfirmDialog({
            title: "输入用户名确认删除",
            message: "请输入完整用户名以继续删除。",
            confirmButtonText: "删除用户",
            variant: "danger",
            input: {
                label: "用户名",
                placeholder: userName,
                expectedValue: userName,
                mismatchMessage: "输入的用户名与当前用户不一致。"
            }
        });

        if (!deleteConfirmation.confirmed) {
            return;
        }

        // 将已确认的用户名随原表单提交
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