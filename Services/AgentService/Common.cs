using System.Security.Claims;

namespace DeviceStatusBeacon.Services;

/// <summary>
/// 智能分析服务
/// </summary>
/// <param name="dbContext">数据库上下文</param>
/// <param name="queryService">设备状态查询服务</param>
/// <param name="httpClient">模型服务 HTTP 客户端</param>
/// <param name="agentProtector">模型服务密钥保护器</param>
public sealed partial class AgentService(
	DeviceStatusBeaconContext dbContext,
	IDeviceStatusQueryService queryService,
	[FromKeyedServices(nameof(AgentService))] HttpClient httpClient,
	AgentProtector agentProtector) {
	/// <summary>
	/// 获取当前登录用户的 ID
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <returns>当前用户 ID</returns>
	private static Guid GetCurrentUserId(ClaimsPrincipal principal) =>
		principal.GetAuthenticatedUserId()
			?? throw new AgentException(StatusCodes.Status401Unauthorized, "当前用户未登录");
}