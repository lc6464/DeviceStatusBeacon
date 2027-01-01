namespace DeviceStatusBeacon.Api;

/// <summary>
/// 智能分析 Minimal API 注册扩展方法
/// </summary>
public static class AgentApiEndpointRouteBuilderExtensions {
	/// <summary>
	/// 为 <see cref="IEndpointRouteBuilder"/> 提供智能分析 Minimal API 注册相关的扩展方法组
	/// </summary>
	/// <param name="endpoints">内部 API 路由组</param>
	extension(IEndpointRouteBuilder endpoints) {
		/// <summary>
		/// 注册智能分析内部 Minimal API 端点
		/// </summary>
		/// <returns>当前端点构建器</returns>
		public IEndpointRouteBuilder MapAgentInternalApiEndpoints() {
			var group = endpoints.MapGroup("/agent")
				.RequireAuthorization(AuthorizationPolicyNames.InteractiveDeviceManagement)
				.WithTags("InternalAgent");

			var provider = group.MapGroup("/provider");
			provider.MapGet("", AgentApiHandlers.GetProviderAsync)
				.WithRateLimit(RateLimitCategory.Read)
				.WithName("GetAgentProvider");

			provider.MapPut("", AgentApiHandlers.SaveProviderAsync)
				.WithRateLimit(RateLimitCategory.ManagementWrite)
				.WithName("SaveAgentProvider");

			provider.MapDelete("", AgentApiHandlers.DeleteProviderAsync)
				.WithRateLimit(RateLimitCategory.ManagementWrite)
				.WithName("DeleteAgentProvider");

			group.MapPost("/chat", AgentApiHandlers.ChatAsync)
				.WithRateLimit(RateLimitCategory.AgentChat)
				.WithName("AgentChat");

			return endpoints;
		}
	}
}