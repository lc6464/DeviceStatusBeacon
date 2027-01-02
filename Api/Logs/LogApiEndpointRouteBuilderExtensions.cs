namespace DeviceStatusBeacon.Api.Logs;

/// <summary>
/// 日志 Minimal API 注册扩展方法
/// </summary>
public static class LogApiEndpointRouteBuilderExtensions {
	/// <summary>
	/// 为 <see cref="IEndpointRouteBuilder"/> 提供日志 Minimal API 注册相关的扩展方法组
	/// </summary>
	/// <param name="endpoints">应用 API 路由组</param>
	extension(IEndpointRouteBuilder endpoints) {
		/// <summary>
		/// 注册日志查询公开 Minimal API 端点
		/// </summary>
		/// <returns>当前端点构建器</returns>
		public IEndpointRouteBuilder MapLogApiEndpoints() {
			var queryGroup = endpoints.MapGroup("/logs")
				.WithRateLimit(RateLimitCategory.Read)
				.WithTags("Logs")
				.RequireAuthorization(AuthorizationPolicyNames.ApiCredentialQueryAccess);

			queryGroup.MapGet("", LogApiHandlers.GetLogsAsync)
				.WithName("GetLogs");

			queryGroup.MapGet("/{onlineLogId:long}", LogApiHandlers.GetOnlineLogAsync)
				.WithName("GetOnlineLogById");

			return endpoints;
		}

		/// <summary>
		/// 注册日志内部 Minimal API 端点
		/// </summary>
		/// <returns>当前端点构建器</returns>
		public IEndpointRouteBuilder MapLogInternalApiEndpoints() {
			var group = endpoints.MapGroup("/logs")
				.WithTags("InternalLogs");

			group.MapGet("/export", LogApiHandlers.ExportLogsAsync)
				.WithRateLimit(RateLimitCategory.Read)
				.RequireAuthorization(AuthorizationPolicyNames.InteractiveUser)
				.WithName("ExportLogs");

			group.MapPost("/by-name/{deviceName:identityName}", LogApiHandlers.CreateInternalOnlineLogAsync)
				.WithRateLimit(RateLimitCategory.LogWrite)
				.RequireAuthorization(AuthorizationPolicyNames.InteractiveDeviceManagement)
				.WithName("CreateOnlineLogByDeviceName");

			group.MapGet("/{onlineLogId:long}", LogApiHandlers.GetOnlineLogAsync)
				.WithRateLimit(RateLimitCategory.Read)
				.RequireAuthorization(AuthorizationPolicyNames.InteractiveUser)
				.WithName("GetOnlineLog");

			group.MapPut("/{onlineLogId:long}/message", LogApiHandlers.UpdateOnlineLogMessageAsync)
				.WithRateLimit(RateLimitCategory.LogWrite)
				.RequireAuthorization(AuthorizationPolicyNames.InteractiveDeviceManagement)
				.WithName("UpdateOnlineLogMessage");

			group.MapDelete("/{onlineLogId:long}", LogApiHandlers.DeleteOnlineLogAsync)
				.WithRateLimit(RateLimitCategory.LogWrite)
				.RequireAuthorization(AuthorizationPolicyNames.InteractiveDeviceManagement)
				.WithName("DeleteOnlineLog");

			return endpoints;
		}
	}
}