using DeviceStatusBeacon.Api.ApiCredentials;
using DeviceStatusBeacon.Api.Devices;
using DeviceStatusBeacon.Api.Logs;

namespace DeviceStatusBeacon.Api;

/// <summary>
/// 应用 Minimal API 注册扩展方法
/// </summary>
public static class ApplicationApiEndpointRouteBuilderExtensions {
	/// <summary>
	/// 为 <see cref="IEndpointRouteBuilder"/> 提供应用 Minimal API 注册方法
	/// </summary>
	/// <param name="endpoints">当前应用正在配置的端点路由构建器</param>
	extension(IEndpointRouteBuilder endpoints) {
		/// <summary>
		/// 注册应用的全部 Minimal API 端点
		/// </summary>
		/// <returns>当前端点构建器</returns>
		public IEndpointRouteBuilder MapApplicationApiEndpoints() {
			// 将服务异常统一转换为 API 错误响应
			var api = endpoints.MapGroup("/api")
				.AddEndpointFilter(ApiEndpointFilters.HandleServiceExceptionAsync);

			// 公开 API 使用签名认证
			api.MapDeviceApiEndpoints();
			api.MapLogApiEndpoints();

			// 集中注册使用 Cookie 认证的内部 API，在各模块的业务校验前验证防伪令牌
			var internalApi = api.MapGroup("/internal")
				.AddEndpointFilter(ApiEndpointFilters.ValidateAntiforgeryTokenAsync);

			internalApi.MapDashboardInternalApiEndpoints();
			internalApi.MapDeviceInternalApiEndpoints();
			internalApi.MapLogInternalApiEndpoints();
			internalApi.MapUserInternalApiEndpoints();
			internalApi.MapApiCredentialInternalApiEndpoints();
			internalApi.MapAgentInternalApiEndpoints();
			return endpoints;
		}
	}
}