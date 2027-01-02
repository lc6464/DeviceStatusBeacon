namespace DeviceStatusBeacon.Api.Logs;

/// <summary>
/// 日志列表 API 响应
/// </summary>
/// <param name="Pagination">分页数据</param>
/// <param name="Logs">日志数据列表</param>
public sealed record LogListApiResponse(
	PaginationData Pagination,
	IReadOnlyCollection<OnlineLogData> Logs
) {
	/// <summary>
	/// 从日志列表数据创建 API 响应。
	/// </summary>
	/// <param name="data">日志列表数据</param>
	/// <returns>日志列表 API 响应</returns>
	public static LogListApiResponse FromData(LogListData data) =>
		new(data.Pagination, data.Logs);
}