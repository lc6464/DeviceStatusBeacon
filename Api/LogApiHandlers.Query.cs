using Microsoft.AspNetCore.Mvc;

namespace DeviceStatusBeacon.Api;

internal static partial class LogApiHandlers {
	/// <summary>
	/// 获取当前主体可读取的日志列表
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="deviceStatusQueryService">设备状态查询服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <param name="device">设备名称或显示名称筛选关键字</param>
	/// <param name="exact">是否按设备名称精确匹配</param>
	/// <param name="from">开始时间，包含此时间</param>
	/// <param name="to">结束时间，不包含此时间</param>
	/// <param name="pageNumber">页码</param>
	/// <param name="pageSize">每页数量</param>
	/// <returns>日志列表 API 响应</returns>
	public static async Task<LogListApiResponse> GetLogsAsync(
		HttpContext context,
		IDeviceStatusQueryService deviceStatusQueryService,
		CancellationToken cancellationToken,
		string? device = null,
		bool exact = false,
		DateTimeOffset? from = null,
		DateTimeOffset? to = null,
		int pageNumber = 1,
		int pageSize = 20) {
		var logs = await deviceStatusQueryService.GetLogsAsync(
			context.User,
			device,
			pageNumber,
			pageSize,
			exact,
			from,
			to,
			cancellationToken);

		return LogListApiResponse.FromData(logs);
	}

	/// <summary>
	/// 导出当前主体可读取的日志列表
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="deviceStatusQueryService">设备状态查询服务</param>
	/// <param name="count">导出条目数</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <param name="device">设备名称或显示名称筛选关键字</param>
	/// <param name="exact">是否按设备名称精确匹配</param>
	/// <param name="from">开始时间，包含此时间</param>
	/// <param name="to">结束时间，不包含此时间</param>
	/// <returns>日志列表 CSV 文件响应</returns>
	public static async Task<IResult> ExportLogsAsync(
		HttpContext context,
		IDeviceStatusQueryService deviceStatusQueryService,
		int count,
		CancellationToken cancellationToken,
		string? device = null,
		bool exact = false,
		DateTimeOffset? from = null,
		DateTimeOffset? to = null) {
		var logs = await deviceStatusQueryService.GetLogsForExportAsync(
			context.User, device, exact, from, to, count, cancellationToken);

		return ApiCsvResults.FromLogs(logs);
	}

	/// <summary>
	/// 获取单条在线日志详细信息
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="onlineLogId">在线日志 ID</param>
	/// <param name="deviceStatusQueryService">设备状态查询服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>在线日志详细信息或统一错误响应</returns>
	public static async Task<IResult> GetOnlineLogAsync(
		HttpContext context,
		[FromRoute] long onlineLogId,
		IDeviceStatusQueryService deviceStatusQueryService,
		CancellationToken cancellationToken) {
		var onlineLog = await deviceStatusQueryService.GetOnlineLogByIdAsync(context.User, onlineLogId, cancellationToken);

		return onlineLog is null
			? ApiProblemResults.OnlineLogNotFound(context)
			: Results.Ok(onlineLog);
	}
}