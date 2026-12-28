namespace DeviceStatusBeacon.Api;

/// <summary>
/// 用户管理 Minimal API 注册扩展方法
/// </summary>
public static class UserApiEndpointRouteBuilderExtensions {
	/// <summary>
	/// 为 <see cref="IEndpointRouteBuilder"/> 提供用户管理 Minimal API 注册相关的扩展方法组
	/// </summary>
	/// <param name="endpoints">内部 API 路由组</param>
	extension(IEndpointRouteBuilder endpoints) {
		/// <summary>
		/// 注册用户管理内部 Minimal API 端点
		/// </summary>
		/// <returns>当前端点构建器</returns>
		public IEndpointRouteBuilder MapUserInternalApiEndpoints() {
			var group = endpoints.MapGroup("/users/{userId:guid}")
				.RequireAuthorization(AuthorizationPolicyNames.InteractiveAdminOnly)
				.WithTags("InternalUsers");

			group.MapGet("/available-devices", UserApiHandlers.GetAvailableDevicesAsync)
				.WithRateLimit(RateLimitCategory.Read)
				.WithName("GetUserAvailableDevices");

			group.MapPut("/authorized-devices", UserApiHandlers.SetUserAuthorizedDevicesAsync)
				.WithRateLimit(RateLimitCategory.ManagementWrite)
				.WithName("SetUserAuthorizedDevices");

			return endpoints;
		}
	}
}