using System.Globalization;

namespace DeviceStatusBeacon.Services;

public sealed partial class AgentChatService {
	/// <summary>
	/// 查询系统概览及近期活动样本
	/// </summary>
	/// <param name="session">设备状态查询会话</param>
	/// <param name="_">系统概览查询参数，无实际作用，便于上游校验参数</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>可见设备和日志的统计结果</returns>
	private async Task<ToolResult> GetOverviewAsync(DeviceStatusQuerySession session, GetSystemOverviewArguments _, CancellationToken cancellationToken) {
		// 复用仪表板统计口径，向模型说明当前用户可见的设备范围及其统计数据和近期活动
		var overview = await queryService.GetDashboardOverviewAsync(session, cancellationToken);
		var activity = await queryService.GetDashboardActivityAsync(session, cancellationToken);

		return ToolSuccess(new {
			CurrentUserDeviceVisibility = session.Role.GetDeviceQueryScopeText(),
			overview.AccessibleDeviceCount,
			overview.EnabledDeviceCount,
			overview.RecentActiveDeviceCount,
			overview.RecentActiveWindowHours,
			activity.AccessibleLogCount,
			activity.RecentActiveCutoff,
			activity.RecentDeviceActivities,
			activity.HasMoreDeviceActivities
		}, $"可见设备 {overview.AccessibleDeviceCount} 台，近 {overview.RecentActiveWindowHours} 小时活跃 {overview.RecentActiveDeviceCount} 台。");
	}

	/// <summary>
	/// 分页查询设备
	/// </summary>
	/// <param name="session">设备状态查询会话</param>
	/// <param name="arguments">设备筛选及分页参数</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>设备列表页</returns>
	private async Task<ToolResult> GetDevicesAsync(DeviceStatusQuerySession session, ListDevicesArguments arguments, CancellationToken cancellationToken) {
		var page = await queryService.GetDevicesAsync(
			session,
			arguments.SearchTerm,
			arguments.PageNumber ?? 1,
			arguments.PageSize ?? 10,
			cancellationToken);

		var pagination = page.Pagination;
		return ToolSuccess(new {
			arguments.SearchTerm,
			pagination,
			Devices = page.Devices.Select(GetDeviceSummary)
		}, $"共 {pagination.TotalCount} 台设备，第 {pagination.PageNumber}/{pagination.TotalPages} 页，返回 {page.Devices.Count} 台。");
	}

	/// <summary>
	/// 查询设备详情和最近上报记录
	/// </summary>
	/// <param name="session">设备状态查询会话</param>
	/// <param name="arguments">设备详情查询参数</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>设备详情及近期日志样本</returns>
	private async Task<ToolResult> GetDeviceDetailsAsync(DeviceStatusQuerySession session, GetDeviceDetailsArguments arguments, CancellationToken cancellationToken) {
		if (string.IsNullOrWhiteSpace(arguments.DeviceName)) {
			return ToolError("请指定准确的设备名称。");
		}

		var details = await queryService.GetDeviceDetailsByNameAsync(session, arguments.DeviceName, cancellationToken);
		return details is null
			? ToolError("未找到可见的设备。")
			: ToolSuccess(new {
				Device = GetDeviceSummary(details.Device),
				RecentLogs = details.RecentLogs.Select(GetLogSummary)
			}, $"设备 {details.Device.DeviceName} 的详情及最近 {details.RecentLogs.Count} 条日志。");
	}

	/// <summary>
	/// 按时间范围分页查询指定设备的日志
	/// </summary>
	/// <param name="session">设备状态查询会话</param>
	/// <param name="arguments">设备名称、时间范围及分页参数</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>设备日志列表页</returns>
	private async Task<ToolResult> GetDeviceLogsAsync(DeviceStatusQuerySession session, GetDeviceLogsArguments arguments, CancellationToken cancellationToken) {
		if (string.IsNullOrWhiteSpace(arguments.DeviceName)) {
			return ToolError("请指定准确的设备名称。");
		}

		var page = await queryService.GetLogsByDeviceNameAsync(
			session,
			arguments.DeviceName,
			arguments.PageNumber ?? 1,
			arguments.PageSize ?? 5,
			arguments.StartTime,
			arguments.EndTime,
			cancellationToken);

		var pagination = page.Pagination;
		return ToolSuccess(new {
			arguments.DeviceName,
			arguments.StartTime,
			arguments.EndTime,
			pagination,
			Logs = page.Logs.Select(GetLogSummary)
		}, $"设备 {arguments.DeviceName} 共 {pagination.TotalCount} 条日志，第 {pagination.PageNumber}/{pagination.TotalPages} 页，返回 {page.Logs.Count} 条。");
	}

	/// <summary>
	/// 查询单条日志的上报详情
	/// </summary>
	/// <param name="session">设备状态查询会话</param>
	/// <param name="arguments">日志详情查询参数</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>日志详情</returns>
	private async Task<ToolResult> GetLogDetailsAsync(DeviceStatusQuerySession session, GetLogDetailsArguments arguments, CancellationToken cancellationToken) {
		if (arguments.OnlineLogId is not long onlineLogId) {
			return ToolError("请指定日志 ID。");
		}

		var log = await queryService.GetOnlineLogByIdAsync(session, onlineLogId, cancellationToken);
		return log is null
			? ToolError("未找到可见的日志。")
			: ToolSuccess(new {
				OnlineLogId = log.OnlineLogId.ToString(CultureInfo.InvariantCulture),
				log.DeviceName,
				log.DeviceDisplayName,
				log.LogTime,
				log.ReportedAddresses,
				log.ReporterRemoteAddress,
				log.SubmitterKind,
				log.SubmittedByUserName,
				log.SubmittedByUserDisplayName,
				log.Message
			}, $"设备 {log.DeviceName} 的日志 {onlineLogId}。");
	}
}