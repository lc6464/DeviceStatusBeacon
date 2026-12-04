using System.Security.Claims;

namespace DeviceStatusBeacon.Services;

public sealed partial class DeviceStatusQueryService {
	/// <inheritdoc/>
	public async Task<LogListData> GetLogsAsync(ClaimsPrincipal principal, string? deviceKeyword, int pageNumber, int pageSize, bool exactDeviceMatch, DateTimeOffset? startTime = null, DateTimeOffset? endTime = null, CancellationToken cancellationToken = default) =>
		await GetLogsAsync(CreateQuerySessionAsync(principal), deviceKeyword, pageNumber, pageSize, exactDeviceMatch: exactDeviceMatch, startTime, endTime, cancellationToken);

	/// <inheritdoc/>
	public async Task<LogListData> GetLogsAsync(DeviceStatusQuerySession session, string? deviceKeyword, int pageNumber, int pageSize, bool exactDeviceMatch, DateTimeOffset? startTime = null, DateTimeOffset? endTime = null, CancellationToken cancellationToken = default) {
		// 构建当前可读取的日志范围，并应用设备筛选
		var filteredLogs = BuildAccessibleLogQuery(session);
		if (exactDeviceMatch && !string.IsNullOrWhiteSpace(deviceKeyword)) {
			var deviceNameLookup = CreateDeviceNameLookup(deviceKeyword);
			filteredLogs = filteredLogs.WhereDeviceName(deviceNameLookup);
		} else {
			var deviceSearchTerm = IdentitySearchTerm.Create(deviceKeyword, lookupNormalizer);
			filteredLogs = filteredLogs.WhereDeviceMatches(deviceSearchTerm);
		}

		return await QueryLogListAsync(session, filteredLogs, pageNumber, pageSize, startTime, endTime, cancellationToken);
	}

	/// <inheritdoc/>
	public async Task<LogListData> GetLogsByDeviceNameAsync(ClaimsPrincipal principal, string deviceName, int pageNumber, int pageSize, DateTimeOffset? startTime = null, DateTimeOffset? endTime = null, CancellationToken cancellationToken = default) =>
		await GetLogsByDeviceNameAsync(CreateQuerySessionAsync(principal), deviceName, pageNumber, pageSize, startTime, endTime, cancellationToken);

	/// <inheritdoc/>
	public async Task<LogListData> GetLogsByDeviceNameAsync(DeviceStatusQuerySession session, string deviceName, int pageNumber, int pageSize, DateTimeOffset? startTime = null, DateTimeOffset? endTime = null, CancellationToken cancellationToken = default) {
		var deviceNameLookup = CreateDeviceNameLookup(deviceName);

		var filteredLogs = BuildAccessibleLogQuery(session)
			.WhereDeviceName(deviceNameLookup);
		return await QueryLogListAsync(session, filteredLogs, pageNumber, pageSize, startTime, endTime, cancellationToken);
	}

	/// <inheritdoc/>
	public async Task<LogListData> GetLogsByDeviceIdAsync(ClaimsPrincipal principal, Guid deviceId, int pageNumber, int pageSize, DateTimeOffset? startTime = null, DateTimeOffset? endTime = null, CancellationToken cancellationToken = default) =>
		await GetLogsByDeviceIdAsync(CreateQuerySessionAsync(principal), deviceId, pageNumber, pageSize, startTime, endTime, cancellationToken);

	/// <inheritdoc/>
	public async Task<LogListData> GetLogsByDeviceIdAsync(DeviceStatusQuerySession session, Guid deviceId, int pageNumber, int pageSize, DateTimeOffset? startTime = null, DateTimeOffset? endTime = null, CancellationToken cancellationToken = default) {
		var filteredLogs = BuildAccessibleLogQuery(session)
			.WhereDeviceId(deviceId);
		return await QueryLogListAsync(session, filteredLogs, pageNumber, pageSize, startTime, endTime, cancellationToken);
	}

	/// <inheritdoc/>
	public async Task<OnlineLogDetails?> GetOnlineLogDetailsAsync(ClaimsPrincipal principal, long onlineLogId, CancellationToken cancellationToken = default) =>
		await GetOnlineLogDetailsAsync(CreateQuerySessionAsync(principal), onlineLogId, cancellationToken);

	/// <inheritdoc/>
	public async Task<OnlineLogDetails?> GetOnlineLogDetailsAsync(DeviceStatusQuerySession session, long onlineLogId, CancellationToken cancellationToken = default) =>
		await BuildAccessibleLogQuery(session)
			.Where(log => log.OnlineLogId == onlineLogId)
			.Select(log => new OnlineLogDetails(
				log.OnlineLogId,
				log.DeviceId,
				log.Device.DeviceName,
				log.Device.DisplayName,
				log.LogTime,
				log.ReportedAddresses,
				log.ReporterRemoteAddress,
				log.SubmittedByUserId,
				log.SubmittedByUser == null ? null : log.SubmittedByUser.UserName,
				log.SubmittedByUser == null ? null : log.SubmittedByUser.DisplayName,
				log.Message))
			.SingleOrDefaultAsync(cancellationToken);

	/// <inheritdoc/>
	public Task<IReadOnlyCollection<OnlineLogSummary>> GetLogsByDeviceNameAsync(DeviceStatusQuerySession session, string deviceName, int take, CancellationToken cancellationToken = default) {
		var deviceNameLookup = CreateDeviceNameLookup(deviceName);

		// 标准化查询数量
		var normalizedTake = NormalizePageSize(take, 1, MaxLogQueryCount);

		// 构建当前可读取的日志范围，并应用设备名称筛选
		var filteredLogs = BuildAccessibleLogQuery(session)
			.WhereDeviceName(deviceNameLookup);

		return QueryLogsPageAsync(filteredLogs, 0, normalizedTake, cancellationToken);
	}

	/// <inheritdoc/>
	public Task<IReadOnlyCollection<OnlineLogSummary>> GetLogsByDeviceIdAsync(DeviceStatusQuerySession session, Guid deviceId, int take, CancellationToken cancellationToken = default) {
		// 标准化查询数量
		var normalizedTake = NormalizePageSize(take, 1, MaxLogQueryCount);

		// 构建当前可读取的日志范围，并应用设备 ID 筛选
		var filteredLogs = BuildAccessibleLogQuery(session)
			.WhereDeviceId(deviceId);

		return QueryLogsPageAsync(filteredLogs, 0, normalizedTake, cancellationToken);
	}

	/// <summary>
	/// 按日期范围查询日志列表页数据。
	/// </summary>
	/// <param name="session">查询会话</param>
	/// <param name="filteredLogs">已应用权限和设备筛选的日志查询</param>
	/// <param name="pageNumber">页码</param>
	/// <param name="pageSize">每页数量</param>
	/// <param name="startTime">开始时间，包含此时间</param>
	/// <param name="endTime">结束时间，不包含此时间</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务，任务结果为日志列表页数据</returns>
	private async Task<LogListData> QueryLogListAsync(DeviceStatusQuerySession session, IQueryable<OnlineLog> filteredLogs, int pageNumber, int pageSize, DateTimeOffset? startTime, DateTimeOffset? endTime, CancellationToken cancellationToken) {
		if (startTime.HasValue && endTime.HasValue && startTime.Value >= endTime.Value) {
			throw new DeviceStatusQueryException(StatusCodes.Status422UnprocessableEntity, "开始时间必须早于结束时间");
		}

		// 标准化分页选项
		var normalizedPageNumber = NormalizePageNumber(pageNumber);
		var normalizedPageSize = NormalizePageSize(pageSize, 1, MaxLogQueryCount);

		if (startTime.HasValue) {
			var startTimeUtc = startTime.Value.UtcDateTime;
			filteredLogs = filteredLogs.Where(log => log.LogTime >= startTimeUtc);
		}
		if (endTime.HasValue) {
			var endTimeUtc = endTime.Value.UtcDateTime;
			filteredLogs = filteredLogs.Where(log => log.LogTime < endTimeUtc);
		}

		// 统计查询范围内的日志总量，并按实际总页数纠正页码
		var totalCount = await filteredLogs.CountAsync(cancellationToken);
		normalizedPageNumber = NormalizePageNumberForTotalCount(normalizedPageNumber, normalizedPageSize, totalCount);

		// 查询当前页的日志列表
		var logs = await QueryLogsPageAsync(
			filteredLogs,
			CalculateSkipCount(normalizedPageNumber, normalizedPageSize),
			normalizedPageSize,
			cancellationToken);

		return new(
			session.ToData(),
			new(totalCount, normalizedPageNumber, normalizedPageSize),
			logs);
	}

	/// <summary>
	/// 查询日志分页数据。
	/// </summary>
	/// <param name="logs">已应用全部过滤的日志查询</param>
	/// <param name="skip">已经规范化的跳过数量</param>
	/// <param name="take">已经规范化的查询数量</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务，任务结果为日志列表</returns>
	private static async Task<IReadOnlyCollection<OnlineLogSummary>> QueryLogsPageAsync(
		IQueryable<OnlineLog> logs,
		int skip,
		int take,
		CancellationToken cancellationToken) =>
		// 投影为 OnlineLogSummary 并按照日志 ID 降序排序
		await logs
			.OrderByDescending(log => log.OnlineLogId)
			.Skip(skip)
			.Take(take)
			.Select(log => new OnlineLogSummary(
				log.OnlineLogId,
				log.DeviceId,
				log.Device.DeviceName,
				log.Device.DisplayName,
				log.LogTime,
				log.ReportedAddresses,
				log.ReporterRemoteAddress,
				log.SubmittedByUserId,
				log.SubmittedByUser == null ? null : log.SubmittedByUser.UserName,
				log.SubmittedByUser == null ? null : log.SubmittedByUser.DisplayName,
				log.Message))
			.ToListAsync(cancellationToken);

	/// <summary>
	/// 基于查询会话构建日志可读取范围查询。
	/// </summary>
	/// <param name="session">查询会话</param>
	/// <returns>日志可读取范围查询</returns>
	private IQueryable<OnlineLog> BuildAccessibleLogQuery(DeviceStatusQuerySession session) {
		var logs = dbContext.OnlineLogs.AsNoTracking();

		return session.Role.GetDeviceQueryScope() switch {
			// 全量查询权限，返回完整查询
			PrincipalQueryScope.Full => logs,

			// 具备有限查询权限时，根据授权主体类型应用对应的设备授权关系
			PrincipalQueryScope.Limited => session.PrincipalKind switch {
				// 用户主体，返回已授权给该用户的设备日志
				DeviceStatusQueryPrincipalKind.User =>
					logs.Where(log => log.Device.AuthorizedUsers.Any(user => user.Id == session.PrincipalId)),

				// API 凭据主体，返回已授权给该 API 凭据的设备日志
				DeviceStatusQueryPrincipalKind.ApiCredential =>
					logs.Where(log => log.Device.AuthorizedApiCredentials.Any(credential => credential.ApiCredentialId == session.PrincipalId)),

				// 其他主体类型不具备有限查询权限，返回空查询
				_ => logs.Where(_ => false)
			},

			// 无查询权限，返回空查询
			_ => logs.Where(_ => false)
		};
	}
}