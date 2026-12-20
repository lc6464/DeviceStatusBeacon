// 比较响应的媒体类型，忽略大小写和字符集等参数
export function hasContentType(response, ...types) {
    const contentType = response.headers.get("content-type") ?? "";
    return types.includes(contentType.split(";", 1)[0].trim().toLowerCase());
}

// 从 JSON 错误响应中读取业务说明，代理或错误页返回其他内容时使用默认提示
export async function readProblemMessage(response, fallbackMessage) {
    if (!hasContentType(response, "application/problem+json", "application/json")) {
        return fallbackMessage;
    }

    try {
        const problem = await response.json();
        // 模型校验的具体说明位于 errors，优先展示字段错误，而不是通用标题
        if (problem.errors != null && typeof problem.errors === "object") {
            const messages = Object.values(problem.errors)
                .flat()
                .filter(message => typeof message === "string" && message.trim());
            if (messages.length > 0) {
                return messages.join("\n");
            }
        }
        return [problem.detail, problem.title].find(message => typeof message === "string" && message.trim()) || fallbackMessage;
    } catch {
        return fallbackMessage;
    }
}

// 保留页面主动提供的错误说明，网络和解析异常使用当前操作的默认提示
export function getErrorMessage(error, fallbackMessage) {
    return error instanceof Error && error.name === "Error" && error.message ? error.message : fallbackMessage;
}