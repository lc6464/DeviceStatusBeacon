const activityTarget = document.getElementById("dashboard-activity");
const totalLogCountTarget = document.getElementById("dashboard-total-log-count");
const logShortcutTarget = document.getElementById("dashboard-log-shortcut");
const deviceNamePlaceholder = "DeviceNamePlaceholder";

// 列表中的上报时间共用同一个格式化器
const dateTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
});

// 仪表板页面是单实例结构，直接按约定的元素 ID 读取即可
if (activityTarget instanceof HTMLElement) {
    const activityUrl = activityTarget.dataset.activityUrl;
    const deviceDetailsUrlTemplate = activityTarget.dataset.deviceDetailsUrlTemplate;
    const logsPageUrl = activityTarget.dataset.logsUrl;
    const recentActiveWindowHours = Number(activityTarget.dataset.recentActiveWindowHours);
    void loadDashboardActivity(activityUrl, activityTarget, totalLogCountTarget, {
        deviceDetailsUrlTemplate,
        logsPageUrl,
        recentActiveWindowHours
    });
}

// 加载仪表板最近活动数据，并在成功后刷新对应内容区域
async function loadDashboardActivity(activityUrl, target, totalLogCountTarget, options) {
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
        renderDashboardActivity(target, data, totalLogCountTarget, options);
    } catch {
        // 按需摘要与最近活动共享同一请求，失败时统一回落到占位值
        totalLogCountTarget.textContent = "-";
        logShortcutTarget.replaceChildren();
        target.replaceChildren(createEmptyState("最近活动加载失败，请稍后刷新页面重试。"));
    }
}

// 把最近活动响应数据渲染为设备活动列表
function renderDashboardActivity(target, data, totalLogCountTarget, { deviceDetailsUrlTemplate, logsPageUrl, recentActiveWindowHours }) {
    const recentDeviceActivities = data.recentDeviceActivities;
    totalLogCountTarget.textContent = data.accessibleLogCount;

    // 使用服务端统计起点和页面提供的窗口长度推算范围，不依赖浏览器当前时间
    const recentActiveCutoff = Date.parse(data.recentActiveCutoff);
    const url = new URL(logsPageUrl, window.location.origin);
    url.searchParams.set("from", new Date(recentActiveCutoff).toISOString());
    url.searchParams.set("to", new Date(recentActiveCutoff + recentActiveWindowHours * 60 * 60 * 1000).toISOString());
    logShortcutTarget.replaceChildren(createElement("a", {
        className: "button button--secondary",
        text: `近 ${recentActiveWindowHours} 小时日志`,
        attributes: { href: url.href }
    }));

    // 设备日志入口统一使用精确匹配，全局日志入口不附加设备筛选条件
    url.searchParams.set("exact", "true");
    target.replaceChildren(renderRecentDeviceActivities(recentDeviceActivities, deviceDetailsUrlTemplate, url.href));
    if (data.hasMoreDeviceActivities) {
        target.append(createElement("p", {
            className: "dashboard-activity__note subtext",
            text: `此列表仅展示最近活动的 ${recentDeviceActivities.length} 台设备，可通过页面右上角按钮查询更多日志。`
        }));
    }
}

// 渲染近期活跃设备列表
function renderRecentDeviceActivities(devices, deviceDetailsUrlTemplate, recentLogsUrl) {
    if (devices.length === 0) {
        return createEmptyState("近期暂无设备活动。");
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
        const reportedAddresses = device.latestReportedAddresses ?? [];
        const latestReportedAddresses = reportedAddresses.length === 0
            ? "暂无地址"
            : reportedAddresses.slice(0, 2).join(", ");

        // 使用 textContent 路径组装纯文本字段，避免依赖模板拼接和 HTML 转义
        const article = createElement("article", {
            className: "dashboard-activity-item",
            children: [
                createElement("div", {
                    className: "dashboard-activity-item__main",
                    children: [
                        createElement("div", {
                            className: "dashboard-activity-item__identity",
                            children: [
                                createElement("span", {
                                    className: `status-pill ${enabledClass}`,
                                    text: enabledText
                                }),
                                createDeviceIdentity(deviceName, device.displayName, deviceDetailsUrl)
                            ]
                        }),
                        createElement("div", {
                            className: "dashboard-activity-item__summary",
                            children: [
                                createLabeledDetail("近期日志", device.recentLogCount, { href: deviceLogsUrl.href }),
                                createLabeledDetail("最近上报时间", dateTimeFormatter.format(new Date(device.latestLogTime)))
                            ]
                        })
                    ]
                }),
                createElement("div", {
                    className: "dashboard-activity-item__details",
                    children: [
                        createLabeledDetail("最近地址", latestReportedAddresses, {
                            valueClassName: "network-address",
                            overflowText: reportedAddresses.length > 2 ? "..." : null
                        }),
                        createLabeledDetail("来源地址", latestReporterRemoteAddress, {
                            valueClassName: "network-address"
                        })
                    ]
                })
            ]
        });

        list.append(article);
    }

    return list;
}

// 创建用于“标签 + 值”结构的详情行
function createLabeledDetail(label, value, { valueClassName, overflowText, href } = {}) {
    // 传入 href 时让标签和值整体可点击，其余详情仍使用普通容器
    const row = createElement(href != null ? "a" : "div", {
        attributes: { href }
    });
    const valueElement = createElement("span", {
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

// 创建 Dashboard 和列表页共用的设备身份结构
function createDeviceIdentity(deviceName, displayName, deviceDetailsUrl) {
    const identity = createElement("div", {
        className: "entity-identity"
    });

    if (displayName != null) {
        identity.append(createElement("span", {
            className: "entity-identity__display",
            text: displayName
        }));
    }

    identity.append(createElement("a", {
        className: "entity-identity__name entity-identity__link",
        text: deviceName,
        attributes: { href: deviceDetailsUrl }
    }));

    return identity;
}

// 创建统一的空状态占位块
function createEmptyState(message) {
    return createElement("div", {
        className: "empty-state",
        text: message
    });
}

// 创建带可选类名、文本和子节点的 HTML 元素
function createElement(tagName, { className, text, children = [], attributes = {} } = {}) {
    const element = document.createElement(tagName);

    if (className) {
        element.className = className;
    }

    if (text !== undefined) {
        // 统一走 textContent，把动态值限制为纯文本写入
        element.textContent = String(text);
    }

    for (const [name, value] of Object.entries(attributes)) {
        if (value !== undefined && value !== null) {
            element.setAttribute(name, String(value));
        }
    }

    for (const child of children) {
        if (child) {
            // 只接受已构造完成的节点，避免把原始字符串混入 DOM 构造路径
            element.append(child);
        }
    }

    return element;
}