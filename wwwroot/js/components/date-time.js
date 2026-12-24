/** @typedef {"full"|"compact"} DateTimeFormat 完整日期时间或省略年份和秒的紧凑格式 */

/** 显示年月日和时分秒的完整日期时间格式化器 */
const fullDateTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
});

/** 显示月日和时分的紧凑日期时间格式化器 */
const compactDateTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
});

/**
 * 解析带有 UTC 标记或时区偏移的日期时间
 * @param {string} dateTime ISO 8601 日期时间
 * @returns {Date|null} 对应的时间点，未指定时区或无法解析时返回 null
 */
export function parseDateTimeWithOffset(dateTime) {
    // 仅转换带时区的时间点，日期和本地时间应保留原文
    if (!/(?:Z|[+-]\d{2}:?\d{2})$/.test(dateTime)) {
        return null;
    }

    const date = new Date(dateTime);
    return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * 按当前时区格式化日期和时间
 * @param {Date} date 要显示的时间点
 * @param {DateTimeFormat} [format] 显示格式，默认为完整格式
 * @returns {string} 完整格式精确到秒，紧凑格式精确到分钟
 */
export function formatLocalDateTime(date, format = "full") {
    const formatter = format === "compact" ? compactDateTimeFormatter : fullDateTimeFormatter;
    return formatter.format(date);
}

/**
 * 生成 datetime-local 控件使用的本地日期时间
 * @param {Date} date 要显示的时间点
 * @returns {string} 精确到分钟的本地日期时间
 */
export function formatLocalDateTimeInput(date) {
    // 使用该时间点的时区偏移，兼顾夏令时切换前后的差异
    const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return localDate.toISOString().slice(0, 16);
}