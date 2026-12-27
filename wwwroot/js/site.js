// 仅在标记的输入框首次获得焦点时全选，后续聚焦保留用户的选区
for (const input of document.querySelectorAll("input.select-on-first-focus")) {
    if (input instanceof HTMLInputElement) {
        input.addEventListener("focus", () => input.select(), { once: true });
    }
}

// 将页面初始时间转换为本地时间，动态时间由创建方负责
void localizePageTimes();

/** 按浏览器时区显示页面中的时间点，无法转换时保留服务端文本 */
async function localizePageTimes() {
    const timeElements = document.querySelectorAll("time[datetime]");
    if (timeElements.length === 0) {
        return;
    }

    const { formatLocalDateTime, parseDateTimeWithOffset } = await import("./components/date-time.js");
    for (const time of timeElements) {
        if (time instanceof HTMLTimeElement) {
            const date = parseDateTimeWithOffset(time.dateTime);
            if (date != null) {
                time.textContent = formatLocalDateTime(date);
            }
        }
    }
}