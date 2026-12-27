/**
 * 判断响应的媒体类型是否在允许列表中
 * @param {Response} response 待检查的响应
 * @param {...string} types 可接受的小写媒体类型
 * @returns {boolean} 是否匹配任一媒体类型
 */
export function hasContentType(response, ...types) {
    // 提取分号前的媒体类型并转为小写，忽略字符集等参数
    const contentType = response.headers.get("content-type") ?? "";
    return types.includes(contentType.split(";", 1)[0].trim().toLowerCase());
}

/**
 * 从接口错误响应中提取可展示的错误信息
 * @param {Response} response 接口错误响应
 * @param {string} fallbackMessage 缺少错误说明或解析失败时的提示
 * @returns {Promise<string>} 可直接展示的错误说明
 */
export async function readProblemMessage(response, fallbackMessage) {
    if (!hasContentType(response, "application/problem+json", "application/json")) {
        return fallbackMessage;
    }

    try {
        const problem = await response.json();
        // 优先合并各字段的校验错误，保留服务端提供的具体说明
        if (problem.errors != null && typeof problem.errors === "object") {
            const messages = Object.values(problem.errors)
                .flat()
                .filter(message => typeof message === "string" && message.trim());
            if (messages.length > 0) {
                return messages.join("\n");
            }
        }
        // 没有字段错误时依次尝试详情、标题和默认提示
        return [problem.detail, problem.title].find(message => typeof message === "string" && message.trim()) || fallbackMessage;
    } catch {
        return fallbackMessage;
    }
}

/**
 * 根据捕获的异常选择要展示的错误提示
 * @param {unknown} error 当前操作抛出的异常
 * @param {string} fallbackMessage 无法使用异常消息时的默认提示
 * @returns {string} 名称为 Error 的异常所携带的非空消息，其他情况返回默认提示
 */
export function getErrorMessage(error, fallbackMessage) {
    // 保留普通 Error 的消息，避免直接展示网络请求或 JSON 解析失败时浏览器生成的技术信息
    return error instanceof Error && error.name === "Error" && error.message ? error.message : fallbackMessage;
}