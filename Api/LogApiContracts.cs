namespace DeviceStatusBeacon.Api;

/// <summary>
/// 日志列表 API 响应。
/// </summary>
/// <param name="Pagination">分页数据</param>
/// <param name="Logs">日志摘要列表</param>
public sealed record LogListApiResponse(
	PaginationData Pagination,
	IReadOnlyCollection<OnlineLogSummary> Logs
);