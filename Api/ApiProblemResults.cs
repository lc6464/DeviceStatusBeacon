using DeviceStatusBeacon.Pages.Errors;

namespace DeviceStatusBeacon.Api;

/// <summary>
/// Minimal API ProblemDetails 响应帮助方法。
/// </summary>
internal static class ApiProblemResults {
	/// <summary>
	/// 将服务层业务异常转换为统一错误响应。
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="exception">服务层业务异常</param>
	/// <returns>ProblemDetails JSON 响应</returns>
	public static IResult FromServiceException(HttpContext context, ServiceException exception) =>
		CreateProblem(context, exception.StatusCode, exception.ProblemTitle, exception.Message);

	/// <summary>
	/// 创建设备不存在的统一错误响应。
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <returns>ProblemDetails JSON 响应</returns>
	public static IResult DeviceNotFound(HttpContext context) =>
		CreateProblem(context, StatusCodes.Status404NotFound, "目标设备不存在", "未找到指定的设备。");

	/// <summary>
	/// 创建用户不存在的统一错误响应
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <returns>ProblemDetails JSON 响应</returns>
	public static IResult UserNotFound(HttpContext context) =>
		CreateProblem(context, StatusCodes.Status404NotFound, "目标用户不存在", "未找到指定的用户。");

	/// <summary>
	/// 创建在线日志不存在的统一错误响应。
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <returns>ProblemDetails JSON 响应</returns>
	public static IResult OnlineLogNotFound(HttpContext context) =>
		CreateProblem(context, StatusCodes.Status404NotFound, "目标日志不存在", "未找到指定的日志。");

	/// <summary>
	/// 创建防伪令牌无效的统一错误响应。
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <returns>ProblemDetails JSON 响应</returns>
	public static IResult InvalidAntiforgeryToken(HttpContext context) =>
		CreateProblem(context, StatusCodes.Status400BadRequest, "请求令牌无效", "请求缺少有效的防伪令牌。");

	/// <summary>
	/// 创建统一 ProblemDetails JSON 响应。
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="statusCode">HTTP 状态码</param>
	/// <param name="title">错误标题</param>
	/// <param name="detail">错误详情</param>
	/// <returns>ProblemDetails JSON 响应</returns>
	public static IResult CreateProblem(HttpContext context, int statusCode, string title, string detail) =>
		Results.Problem(ErrorPageHelper.CreateProblemDetails(
			context,
			statusCode,
			title,
			detail,
			$"{context.Request.PathBase}{context.Request.Path}{context.Request.QueryString}"));
}