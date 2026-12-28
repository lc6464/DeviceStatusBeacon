namespace DeviceStatusBeacon.Api;

/// <summary>
/// Dashboard 相关 Minimal API 处理逻辑
/// </summary>
internal static class DashboardApiHandlers {
	/// <summary>
	/// 获取 Dashboard 最近活动数据
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="deviceStatusQueryService">设备状态查询服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>最近活动数据</returns>
	public static Task<DashboardActivityData> GetActivityAsync(
		HttpContext context,
		IDeviceStatusQueryService deviceStatusQueryService,
		CancellationToken cancellationToken) =>
		deviceStatusQueryService.GetDashboardActivityAsync(context.User, cancellationToken);
}