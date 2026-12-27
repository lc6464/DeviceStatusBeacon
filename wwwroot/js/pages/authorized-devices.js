import { showConfirmDialog } from "../components/confirm-dialog.js";
import { createButton, createElement, createEntityIdentity, createNotice } from "../components/dom.js";
import { getErrorMessage, hasContentType, readProblemMessage } from "../components/problem-details.js";

/**
 * @typedef {object} AccessDeviceSummary 授权列表与候选列表共用的设备摘要
 * @property {string} deviceId 设备 ID
 * @property {string} deviceName 设备名称
 * @property {string|null} displayName 设备显示名称
 */

/**
 * @typedef {object} DeviceSearchResult 当前候选设备页
 * @property {string} q 本次搜索的关键字
 * @property {AccessDeviceSummary[]} devices 服务端返回的候选设备
 * @property {{pageNumber: number, totalPages: number}} pagination 服务端分页信息
 */

const root = /** @type {HTMLElement} */ (document.querySelector("[data-device-authorization-root]"));
const editor = root?.querySelector("[data-editor]");

if (editor instanceof HTMLElement) {
    initializeAuthorizationEditor(root, editor);
}

/**
 * 绑定授权编辑操作并初始化已选设备和搜索结果
 * @param {HTMLElement} root 提供接口地址和初始授权的页面容器
 * @param {HTMLElement} editor 提交期间暂停交互的编辑区域
 */
function initializeAuthorizationEditor(root, editor) {
    const scope = root.querySelector("[data-scope]");
    const results = root.querySelector("[data-results]");
    const searchForm = /** @type {HTMLFormElement} */ (root.querySelector("[data-search]"));
    const saveButton = /** @type {HTMLButtonElement} */ (root.querySelector("[data-save]"));
    const discardButton = /** @type {HTMLButtonElement} */ (root.querySelector("[data-discard]"));
    const clearButton = /** @type {HTMLButtonElement} */ (root.querySelector("[data-clear]"));
    const summary = root.querySelector("[data-change-summary]");
    const saveStatus = root.querySelector("[data-save-status]");
    const pageSize = 10;

    // 分别保留开始编辑时和当前的完整授权范围，翻页只改变展示内容
    /** @type {AccessDeviceSummary[]} */
    const devices = JSON.parse(root.querySelector("[data-authorized-devices]").textContent);
    let original = new Map(devices.map(device => [device.deviceId, device]));
    let draft = new Map(original);
    let scopePage = 1;
    /** @type {DeviceSearchResult|null} 最近一次成功加载的候选设备页 */
    let searchResult = null;
    /** @type {AbortController|null} 当前搜索的取消控制器 */
    let searchController = null;
    let removedCount = 0;

    searchForm.addEventListener("submit", event => {
        event.preventDefault();
        const keywordInput = /** @type {HTMLInputElement} */ (searchForm.elements.namedItem("q"));
        void search(keywordInput.value.trim(), 1);
    });
    clearButton.addEventListener("click", clearScope);
    discardButton.addEventListener("click", discardChanges);
    saveButton.addEventListener("click", saveChanges);
    renderEditor();

    /** 刷新授权草稿、变更统计及分页控件 */
    function renderEditor() {
        // 将新增设备排在前面，保留待移除的设备供用户撤销
        const added = [...draft.values()].filter(device => !original.has(device.deviceId)).reverse();
        const all = added.concat([...original.values()]);
        removedCount = all.length - draft.size;
        const changed = added.length > 0 || removedCount > 0;
        summary.textContent = `已选 ${draft.size} 台 · 新增 ${added.length} · 移除 ${removedCount}`;
        clearButton.disabled = draft.size === 0;
        saveButton.disabled = discardButton.disabled = !changed;
        if (changed) {
            window.addEventListener("beforeunload", warnBeforeLeaving);
        } else {
            window.removeEventListener("beforeunload", warnBeforeLeaving);
        }

        const pages = Math.max(1, Math.ceil(all.length / pageSize));
        scopePage = Math.min(scopePage, pages);
        const offset = (scopePage - 1) * pageSize;
        const rows = all.slice(offset, offset + pageSize).map(device => {
            if (!draft.has(device.deviceId)) {
                return deviceRow(device, "撤销", () => edit(device, true), "removed");
            }
            const state = original.has(device.deviceId) ? "" : "added";
            return deviceRow(device, "移除", () => edit(device, false), state);
        });
        renderPage(scope, rows, "尚未选择设备。", scopePage, pages, page => {
            scopePage = page;
            renderEditor();
        });
        renderResults();
    }

    /**
     * 修改草稿中单个设备的授权状态
     * @param {AccessDeviceSummary} device 目标设备
     * @param {boolean} include 是否将设备保留在授权范围内
     */
    function edit(device, include) {
        if (include) {
            draft.set(device.deviceId, device);
            if (!original.has(device.deviceId)) {
                scopePage = 1;
            }
        } else {
            draft.delete(device.deviceId);
        }

        saveStatus.replaceChildren();
        renderEditor();
    }

    /**
     * 查询指定页的候选设备
     * @param {string} q 搜索关键字
     * @param {number} pageNumber 从 1 开始的页码
     * @returns {Promise<void>} 查询结束或取消后完成
     */
    async function search(q, pageNumber) {
        // 取消上一次查询，防止较早的响应覆盖当前页
        searchController?.abort();
        const controller = new AbortController();
        searchController = controller;
        searchResult = null;
        results.textContent = "正在搜索";
        const url = new URL(root.dataset.searchUrl, location.href);
        url.search = new URLSearchParams({ q, pageNumber: String(pageNumber), pageSize: String(pageSize) }).toString();
        try {
            const response = await fetch(url, {
                headers: { Accept: "application/json" },
                credentials: "same-origin",
                signal: controller.signal
            });
            if (!response.ok || !hasContentType(response, "application/json")) {
                throw new Error(await readProblemMessage(response, "设备搜索失败。"));
            }

            // 校验候选设备和分页信息，防止无效结果影响后续的草稿编辑
            const { devices, pagination } = await response.json();
            if (!Array.isArray(devices)
                || devices.some(device => typeof device?.deviceId !== "string" || typeof device.deviceName !== "string")
                || !Number.isInteger(pagination?.pageNumber) || pagination.pageNumber < 1
                || !Number.isInteger(pagination.totalPages) || pagination.totalPages < pagination.pageNumber) {
                throw new Error("设备搜索结果无效，请稍后重试。");
            }
            if (!controller.signal.aborted) {
                searchResult = { q, devices, pagination };
                renderResults();
            }
        } catch (error) {
            if (!controller.signal.aborted) {
                results.textContent = getErrorMessage(error, "未能读取设备搜索结果，请稍后重试。");
            }
        }
    }

    /** 显示当前候选设备页和翻页入口 */
    function renderResults() {
        if (!searchResult) {
            if (!searchController) {
                results.textContent = "输入关键词搜索，或留空查看所有可添加的设备。";
            }
            return;
        }

        // 过滤本地已选设备，但保留服务端页码，当前页全部选中后仍可翻页
        const { devices, pagination, q } = searchResult;
        const rows = devices
            .filter(device => !original.has(device.deviceId) && !draft.has(device.deviceId))
            .map(device => deviceRow(device, "添加", () => edit(device, true)));
        const emptyText = devices.length ? "本页设备均已添加。" : "未找到可添加的设备。";
        renderPage(results, rows, emptyText, pagination.pageNumber, pagination.totalPages, page => search(q, page));
    }

    /** 确认后清空草稿中的全部授权 */
    async function clearScope() {
        const result = await showConfirmDialog({
            title: "清空授权",
            message: "移除已选的全部设备？保存后才会生效。",
            confirmButtonText: "清空授权",
            variant: "danger"
        });
        if (result.confirmed) {
            draft.clear();
            scopePage = 1;
            saveStatus.replaceChildren();
            renderEditor();
        }
    }

    /** 确认后恢复上次保存的授权集合 */
    async function discardChanges() {
        const result = await showConfirmDialog({
            title: "放弃修改",
            message: "放弃本次全部修改并恢复到开始编辑时的授权范围？",
            confirmButtonText: "放弃修改"
        });
        if (result.confirmed) {
            draft = new Map(original);
            scopePage = 1;
            saveStatus.replaceChildren();
            renderEditor();
        }
    }

    /** 提交授权变更并在成功后更新草稿基准 */
    async function saveChanges() {
        // 在收回有限查询用户的设备授权前，提示管理员确认对 API 凭据的影响
        if (root.dataset.limited === "true" && removedCount > 0) {
            const result = await showConfirmDialog({
                title: "确认收回设备授权",
                message: `确定撤销这 ${removedCount} 台设备的授权吗？用户的 API 凭据也将失去对这些设备的访问权限，后续若需恢复，须逐个重新授权。`,
                confirmButtonText: "确认保存",
                variant: "danger"
            });
            if (!result.confirmed) {
                return;
            }
        }

        // 提交期间锁定草稿，确保成功后使用与请求相同的授权集合作为下一次编辑的起点
        editor.inert = true;
        saveButton.disabled = discardButton.disabled = clearButton.disabled = true;
        saveStatus.textContent = "正在保存";
        try {
            const response = await fetch(root.dataset.saveUrl, {
                method: "PUT",
                credentials: "same-origin",
                headers: {
                    Accept: "application/json",
                    "Content-Type": "application/json",
                    RequestVerificationToken: root.dataset.requestVerificationToken ?? ""
                },
                body: JSON.stringify({
                    originalAuthorizedDeviceIds: [...original.keys()],
                    authorizedDeviceIds: [...draft.keys()]
                })
            });
            if (response.status !== 204) {
                const fallback = response.status === 409 ? "授权冲突，请重新加载后再进行修改" : "保存授权失败。";
                const message = await readProblemMessage(response, fallback);
                throw new Error(response.status === 409 ? `${message}。刷新前请先记录未保存的修改。` : message);
            }

            original = new Map(draft);
            scopePage = 1;
            searchController?.abort();
            searchController = null;
            searchResult = null;
            saveStatus.replaceChildren(createNotice("success", { text: "设备授权已保存。" }));
        } catch (error) {
            const text = getErrorMessage(error, "未能确认保存结果，请刷新后核对。");
            saveStatus.replaceChildren(createNotice("danger", { text }));
        } finally {
            editor.inert = false;
            renderEditor();
        }
    }
}

/**
 * 创建设备标识及对应的授权操作按钮
 * @param {AccessDeviceSummary} device 当前设备
 * @param {string} action 按钮文字
 * @param {() => void} onClick 点击按钮时执行的授权操作
 * @param {""|"added"|"removed"} [state] 草稿相对原授权的变化
 * @returns {HTMLDivElement} 设备行
 */
function deviceRow(device, action, onClick, state = "") {
    const identity = createEntityIdentity(device.deviceName, device.displayName);
    const row = createElement("div", { className: "device-row", children: [identity] });
    if (state !== "") {
        row.classList.add(`device-row--${state}`);
        row.append(createElement("span", { text: state === "removed" ? "待移除" : "待新增" }));
    }
    row.append(createButton({
        text: action,
        className: "button button--secondary",
        attributes: { "aria-label": `${action} ${device.deviceName}` }
    }, onClick));
    return row;
}

/**
 * 显示本页设备和翻页按钮
 * @param {Element} container 列表容器
 * @param {HTMLDivElement[]} rows 当前页的设备行
 * @param {string} emptyText 当前页没有可展示设备时的提示
 * @param {number} page 当前页码
 * @param {number} pages 总页数
 * @param {(pageNumber: number) => void} navigate 切换到指定页
 */
function renderPage(container, rows, emptyText, page, pages, navigate) {
    container.replaceChildren(...rows);
    if (rows.length === 0) {
        container.append(createElement("p", { className: "panel__text", text: emptyText }));
    }
    if (pages <= 1) {
        return;
    }

    const pager = createElement("div", { className: "pager" });
    /** @type {[string, number][]} 翻页按钮的文字和目标页码 */
    const pageActions = [["上一页", page - 1], ["下一页", page + 1]];
    for (const [label, target] of pageActions) {
        pager.append(createButton({
            text: label,
            className: "button button--secondary",
            attributes: { disabled: target < 1 || target > pages }
        }, () => navigate(target)));
    }
    pager.append(createElement("span", { className: "pager__summary", text: `第 ${page} / ${pages} 页` }));
    container.append(pager);
}

/**
 * 在存在未保存的授权变更时请求浏览器提示用户
 * @param {BeforeUnloadEvent} event 页面卸载前的事件
 */
function warnBeforeLeaving(event) {
    event.preventDefault();
    event.returnValue = true;
}