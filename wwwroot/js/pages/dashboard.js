import { createElement, createEntityIdentity, createNotice, createTime } from "../components/dom.js";

/**
 * @typedef {object} DeviceActivitySummary 近期设备活动摘要
 * @property {string} deviceName 设备名称
 * @property {string|null} displayName 显示名称
 * @property {boolean} enabled 是否启用
 * @property {string} latestLogTime 最近上报时间
 * @property {string[]} latestReportedAddresses 最近上报的地址
 * @property {string|null} latestReporterRemoteAddress 最近上报的来源地址
 * @property {number} recentLogCount 统计窗口内的日志数
 */

const activityTarget = document.getElementById("dashboard-activity");
const totalLogCountTarget = document.getElementById("dashboard-total-log-count");
const pageHeader = document.querySelector(".page-header");
const deviceNamePlaceholder = "DeviceNamePlaceholder";

// 使用页面提供的地址和统计窗口加载最近活动及日志入口
const activityUrl = activityTarget.dataset.activityUrl;
const deviceDetailsUrlTemplate = activityTarget.dataset.deviceDetailsUrlTemplate;
const logsPageUrl = activityTarget.dataset.logsUrl;
const recentActiveWindowHours = Number(activityTarget.dataset.recentActiveWindowHours);

void loadDashboardActivity();

/** 加载仪表板最近活动及日志统计 */
async function loadDashboardActivity() {
    try {
        const response = await fetch(activityUrl, {
            headers: {
                Accept: "application/json"
            },
            credentials: "same-origin"
        });

        if (!response.ok) {
            throw new Error(`Unexpected response: ${response.status}`);
        }

        const data = await response.json();
        renderDashboardActivity(data);
    } catch {
        // 重置日志总数并在最近活动区域显示加载失败提示
        totalLogCountTarget.textContent = "-";
        activityTarget.replaceChildren(createNotice("danger", { text: "最近活动加载失败，请稍后刷新页面重试。" }));
    }
}

/**
 * 更新日志总数、最近活动列表及页头日志入口
 * @param {object} data 仪表板活动统计
 * @param {number} data.accessibleLogCount 可读取的日志总数
 * @param {string} data.recentActiveCutoff 统计窗口的起始时间
 * @param {DeviceActivitySummary[]} data.recentDeviceActivities 近期有活动的设备
 * @param {boolean} data.hasMoreDeviceActivities 是否还有未展示的设备
 */
function renderDashboardActivity(data) {
    const recentDeviceActivities = data.recentDeviceActivities;
    totalLogCountTarget.textContent = String(data.accessibleLogCount);

    // 使用服务端统计起点和页面提供的窗口长度推算范围，不依赖浏览器当前时间
    const recentActiveCutoff = Date.parse(data.recentActiveCutoff);
    const url = new URL(logsPageUrl, window.location.origin);
    url.searchParams.set("from", new Date(recentActiveCutoff).toISOString());
    url.searchParams.set("to", new Date(recentActiveCutoff + recentActiveWindowHours * 60 * 60 * 1000).toISOString());
    const logShortcut = createElement("a", {
        className: "button button--secondary",
        text: `近 ${recentActiveWindowHours} 小时日志`,
        attributes: { href: url.href }
    });

    // 设备日志入口统一使用精确匹配，全局日志入口不附加设备筛选条件
    url.searchParams.set("exact", "true");
    activityTarget.replaceChildren(createRecentDeviceList(recentDeviceActivities, url.href));
    if (data.hasMoreDeviceActivities) {
        activityTarget.append(createElement("p", {
            className: "subtext",
            text: `此列表仅展示最近活动的 ${recentDeviceActivities.length} 台设备，可通过页面右上角按钮查询更多日志。`
        }));
    }
    pageHeader.append(logShortcut);
}

/**
 * 创建近期活跃设备列表或空状态提示
 * @param {DeviceActivitySummary[]} devices 近期有活动的设备
 * @param {string} recentLogsUrl 已限定时间范围和精确匹配的日志地址
 * @returns {HTMLDivElement} 设备列表或空状态提示
 */
function createRecentDeviceList(devices, recentLogsUrl) {
    if (devices.length === 0) {
        return createElement("div", { className: "empty-state", text: "近期暂无设备活动。" });
    }

    const list = createElement("div", { className: "dashboard-activity-list" });
    const deviceLogsUrl = new URL(recentLogsUrl);
    for (const device of devices) {
        const deviceName = device.deviceName;
        deviceLogsUrl.searchParams.set("device", deviceName);

        const enabledText = device.enabled ? "启用" : "停用";
        const enabledClass = device.enabled ? "status-pill--success" : "status-pill--muted";
        const deviceDetailsUrl = deviceDetailsUrlTemplate.replace(deviceNamePlaceholder, encodeURIComponent(deviceName));
        const latestReporterRemoteAddress = device.latestReporterRemoteAddress ?? "未知";

        // 仪表板最近活动只展示前两个地址，保持和设备列表一致的摘要密度
        const reportedAddresses = device.latestReportedAddresses;
        const latestReportedAddresses = reportedAddresses.slice(0, 2).join(", ");

        // 将设备状态和名称放在卡片头部，与日志摘要并排显示
        const header = createElement("header", {
            children: [
                createElement("span", { className: `status-pill ${enabledClass}`, text: enabledText }),
                createEntityIdentity(deviceName, device.displayName, deviceDetailsUrl)
            ]
        });
        const summary = createElement("div", {
            className: "activity-summary",
            children: [
                createLabeledDetail("近期日志", device.recentLogCount, { href: deviceLogsUrl.href }),
                createLabeledDetail("最近上报时间", createTime(device.latestLogTime))
            ]
        });

        // 单独排列最近上报的地址和来源地址，窄屏时允许两项分行
        const addresses = createElement("div", {
            className: "activity-addresses",
            children: [
                createLabeledDetail("最近地址", latestReportedAddresses, {
                    valueClassName: "network-address",
                    overflowText: reportedAddresses.length > 2 ? "..." : null
                }),
                createLabeledDetail("来源地址", latestReporterRemoteAddress, {
                    valueClassName: "network-address"
                })
            ]
        });
        list.append(createElement("article", { children: [header, summary, addresses] }));
    }

    return list;
}

/**
 * 创建带标签的详情行
 * @param {string} label 标签文字
 * @param {string|number|HTMLElement} value 详情值或已创建的元素
 * @param {{valueClassName?: string, overflowText?: string|null, href?: string}} [options] 值的样式、溢出提示及整行链接
 * @returns {HTMLAnchorElement|HTMLDivElement} 详情行
 */
function createLabeledDetail(label, value, { valueClassName, overflowText, href } = {}) {
    // 传入 href 时让标签和值整体可点击，其余详情仍使用普通容器
    const row = createElement(href != null ? "a" : "div", {
        attributes: { href }
    });
    const valueElement = value instanceof HTMLElement ? value : createElement("span", {
        className: valueClassName,
        text: value
    });

    // 传入 overflowText 时在值后追加 span，提示用户还有更多内容未显示
    if (overflowText != null) {
        valueElement.append(
            " ",
            createElement("span", {
                className: "subtext",
                text: overflowText
            })
        );
    }

    // 标签仍使用独立 span，方便复用现有 detail-label 样式
    row.append(
        createElement("span", {
            className: "detail-label",
            text: label
        }),
        valueElement
    );

    return row;
}