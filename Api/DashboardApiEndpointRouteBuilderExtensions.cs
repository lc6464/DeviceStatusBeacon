namespace DeviceStatusBeacon.Api;

/// <summary>
/// 仪表板 Minimal API 注册扩展方法
/// </summary>
public static class DashboardApiEndpointRouteBuilderExtensions {
	/// <summary>
	/// 为 <see cref="IEndpointRouteBuilder"/> 提供仪表板 Minimal API 注册相关的扩展方法组
	/// </summary>
	/// <param name="endpoints">内部 API 路由组</param>
	extension(IEndpointRouteBuilder endpoints) {
		/// <summary>
		/// 注册仪表板内部 Minimal API 端点
		/// </summary>
		/// <returns>当前端点构建器</returns>
		public IEndpointRouteBuilder MapDashboardInternalApiEndpoints() {
			var group = endpoints.MapGroup("/dashboard")
				.RequireAuthorization(AuthorizationPolicyNames.InteractiveUser)
				.WithTags("Dashboard");

			group.MapGet("/activity", DashboardApiHandlers.GetActivityAsync)
				.WithRateLimit(RateLimitCategory.Read)
				.WithName("GetDashboardActivity");

			return endpoints;
		}
	}
}