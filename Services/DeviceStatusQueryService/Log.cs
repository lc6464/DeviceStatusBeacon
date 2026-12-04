using System.Security.Claims;

namespace DeviceStatusBeacon.Services;

public sealed partial class DeviceStatusQueryService {
	/// <inheritdoc/>
	public async Task<LogListData> GetLogsAsync(ClaimsPrincipal principal, string? deviceKeyword, int pageNumber, int pageSize, bool exactDeviceMatch, DateTimeOffset? startTime = null, DateTimeOffset? endTime = null, CancellationToken cancellationToken = default) =>
		await GetLogsAsync(CreateQuerySessionAsync(principal), deviceKeyword, pageNumber, pageSize, exactDeviceMatch: exactDeviceMatch, startTime, endTime, cancellationToken);

	/// <inheritdoc/>
	public async Task<LogListData> GetLogsAsync(DeviceStatusQuerySession session, string? deviceKeyword, int pageNumber, int pageSize, bool exactDeviceMatch, DateTimeOffset? startTime = null, DateTimeOffset? endTime = null, CancellationToken cancellationToken = default) {
		if (startTime.HasValue && endTime.HasValue && startTime.Value >= endTime.Value) {
			throw new DeviceStatusQueryException(StatusCodes.Status422UnprocessableEntity, "开始时间必须早于结束时间");
		}

		// 标准化分页选项
		var normalizedPageNumber = NormalizePageNumber(pageNumber);
		var normalizedPageSize = NormalizePageSize(pageSize, 1, MaxLogQueryCount);

		// 构建当前可读取的日志范围，并应用设备筛选
		var filteredLogs = BuildAccessibleLogQuery(session);
		if (exactDeviceMatch && !string.IsNullOrWhiteSpace(deviceKeyword)) {
			var deviceNameLookup = IdentityNameLookup.TryCreate(deviceKeyword, lookupNormalizer)
				?? throw new DeviceStatusQueryException(StatusCodes.Status422UnprocessableEntity, "设备名称格式无效，长度应当为 4 到 64 个字符，只能包含字母、数字、下划线和连字符，且首尾必须是字母或数字");
			filteredLogs = filteredLogs.WhereDeviceName(deviceNameLookup);
		} else {
			var deviceSearchTerm = IdentitySearchTerm.Create(deviceKeyword, lookupNormalizer);
			filteredLogs = filteredLogs.WhereDeviceMatches(deviceSearchTerm);
		}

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
		var deviceNameLookup = IdentityNameLookup.TryCreate(deviceName, lookupNormalizer);
		if (deviceNameLookup is null) {
			return Task.FromResult<IReadOnlyCollection<OnlineLogSummary>>([]);
		}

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