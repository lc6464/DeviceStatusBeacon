using Microsoft.AspNetCore.Antiforgery;

namespace DeviceStatusBeacon.Api;

/// <summary>
/// Minimal API 端点过滤器
/// </summary>
internal static class ApiEndpointFilters {
	/// <summary>
	/// 验证内部 API 请求的防伪令牌
	/// </summary>
	/// <param name="invocation">端点调用上下文</param>
	/// <param name="next">后续端点处理委托</param>
	/// <returns>端点结果或防伪令牌无效的错误响应</returns>
	public static async ValueTask<object?> ValidateAntiforgeryTokenAsync(EndpointFilterInvocationContext invocation, EndpointFilterDelegate next) {
		var context = invocation.HttpContext;
		var antiforgery = context.RequestServices.GetRequiredService<IAntiforgery>();

		// 由框架判断请求是否需要校验，GET 等安全方法直接通过
		bool isValid;
		try {
			isValid = await antiforgery.IsRequestValidAsync(context);
		} catch (AntiforgeryValidationException) {
			// 将读取表单令牌时的解析异常与令牌校验失败统一处理
			isValid = false;
		}

		return isValid ? await next(invocation) : ApiProblemResults.InvalidAntiforgeryToken(context);
	}

	/// <summary>
	/// 将服务异常转换为统一错误响应
	/// </summary>
	/// <param name="invocation">端点调用上下文</param>
	/// <param name="next">后续端点处理委托</param>
	/// <returns>端点结果或统一错误响应</returns>
	public static async ValueTask<object?> HandleServiceExceptionAsync(EndpointFilterInvocationContext invocation, EndpointFilterDelegate next) {
		try {
			return await next(invocation);
		} catch (ServiceException e) {
			return ApiProblemResults.FromServiceException(invocation.HttpContext, e);
		}
	}
}