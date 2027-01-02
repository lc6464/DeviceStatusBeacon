using System.Security.Claims;

namespace DeviceStatusBeacon.Services;

public sealed partial class DeviceStatusQueryService {
	/// <inheritdoc/>
	public Task<DashboardOverviewData> GetDashboardOverviewAsync(ClaimsPrincipal principal, CancellationToken cancellationToken = default) =>
		GetDashboardOverviewAsync(CreateQuerySession(principal), cancellationToken);

	/// <inheritdoc/>
	public async Task<DashboardOverviewData> GetDashboardOverviewAsync(DeviceStatusQuerySession session, CancellationToken cancellationToken = default) {
		var recentActiveCutoffUtc = DateTime.UtcNow.AddHours(-DashboardRecentActiveWindowHours);

		// 仪表板首屏仅统计可读取的设备总数、启用数量和近期活跃数量
		var deviceMetrics = await BuildAccessibleDeviceQuery(session)
			.GroupBy(_ => 1)
			.Select(group => new {
				AccessibleDeviceCount = group.Count(),
				EnabledDeviceCount = group.Count(device => device.Enabled),
				RecentActiveDeviceCount = group.Count(device =>
					device.LatestLogTime != null
					&& device.LatestLogTime >= recentActiveCutoffUtc)
			})
			.SingleOrDefaultAsync(cancellationToken);

		return new(
			session.ToData(),
			deviceMetrics?.AccessibleDeviceCount ?? 0,
			deviceMetrics?.EnabledDeviceCount ?? 0,
			deviceMetrics?.RecentActiveDeviceCount ?? 0,
			DashboardRecentActiveWindowHours);
	}

	/// <inheritdoc/>
	public Task<DashboardActivityData> GetDashboardActivityAsync(ClaimsPrincipal principal, CancellationToken cancellationToken = default) =>
		GetDashboardActivityAsync(CreateQuerySession(principal), cancellationToken);

	/// <inheritdoc/>
	public async Task<DashboardActivityData> GetDashboardActivityAsync(DeviceStatusQuerySession session, CancellationToken cancellationToken = default) {
		// 构建当前可读取的设备和日志查询
		var accessibleDevices = BuildAccessibleDeviceQuery(session);
		var accessibleLogs = BuildAccessibleLogQuery(session);
		var recentActiveCutoffUtc = DateTime.UtcNow.AddHours(-DashboardRecentActiveWindowHours);

		// 统计当前可读取的日志总量
		var accessibleLogCount = await accessibleLogs.CountAsync(cancellationToken);

		// 按最近上报时间降序查询活跃设备及其近期日志数量
		// 触发器从同一条日志同步上报时间和地址，因此这些设备必有上报地址
		var recentDeviceActivities = await accessibleDevices
			.Where(device => device.LatestLogTime != null && device.LatestLogTime >= recentActiveCutoffUtc)
			.OrderByDescending(device => device.LatestLogTime)
			.ThenBy(device => device.NormalizedDeviceName)
			.Take(DashboardDeviceActivityCount + 1)
			.Select(device => new DeviceActivitySummary(
				device.DeviceName,
				device.DisplayName,
				device.Enabled,
				device.LatestLogTime!.Value,
				device.LatestReportedAddresses!,
				device.LatestReporterRemoteAddress,
				device.OnlineLogs.Count(log => log.LogTime >= recentActiveCutoffUtc)))
			.ToListAsync(cancellationToken);

		// 根据多取的一台设备判断是否还有更多活动，仅保留仪表板展示的条目
		var hasMoreDeviceActivities = recentDeviceActivities.Count > DashboardDeviceActivityCount;
		if (hasMoreDeviceActivities) {
			recentDeviceActivities.RemoveAt(recentDeviceActivities.Count - 1);
		}

		return new(accessibleLogCount, recentActiveCutoffUtc, recentDeviceActivities, hasMoreDeviceActivities);
	}
}