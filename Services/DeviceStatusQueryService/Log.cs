using System.Security.Claims;

namespace DeviceStatusBeacon.Services;

public sealed partial class DeviceStatusQueryService {
	/// <inheritdoc/>
	public Task<LogListData> GetLogsAsync(ClaimsPrincipal principal, string? deviceKeyword, int pageNumber, int pageSize, bool exactDeviceMatch, DateTimeOffset? startTime = null, DateTimeOffset? endTime = null, CancellationToken cancellationToken = default) =>
		GetLogsAsync(CreateQuerySession(principal), deviceKeyword, pageNumber, pageSize, exactDeviceMatch, startTime, endTime, cancellationToken);

	/// <inheritdoc/>
	public Task<LogListData> GetLogsAsync(DeviceStatusQuerySession session, string? deviceKeyword, int pageNumber, int pageSize, bool exactDeviceMatch, DateTimeOffset? startTime = null, DateTimeOffset? endTime = null, CancellationToken cancellationToken = default) {
		// 构建当前可读取的日志范围，并应用设备和时间范围筛选
		var filteredLogs = BuildLogSearchQuery(session, deviceKeyword, exactDeviceMatch)
			.WhereLogTimeInRange(startTime, endTime);

		return QueryLogPageAsync(session, filteredLogs, pageNumber, pageSize, cancellationToken);
	}

	/// <inheritdoc/>
	public Task<LogListData> GetLogsByDeviceNameAsync(ClaimsPrincipal principal, string deviceName, int pageNumber, int pageSize, DateTimeOffset? startTime = null, DateTimeOffset? endTime = null, CancellationToken cancellationToken = default) =>
		GetLogsByDeviceNameAsync(CreateQuerySession(principal), deviceName, pageNumber, pageSize, startTime, endTime, cancellationToken);

	/// <inheritdoc/>
	public Task<LogListData> GetLogsByDeviceNameAsync(DeviceStatusQuerySession session, string deviceName, int pageNumber, int pageSize, DateTimeOffset? startTime = null, DateTimeOffset? endTime = null, CancellationToken cancellationToken = default) {
		var deviceNameLookup = CreateDeviceNameLookup(deviceName);

		// 构建当前可读取的日志范围，并应用设备名称和时间范围筛选
		var filteredLogs = BuildAccessibleLogQuery(session)
			.WhereDeviceName(deviceNameLookup)
			.WhereLogTimeInRange(startTime, endTime);

		return QueryLogPageAsync(session, filteredLogs, pageNumber, pageSize, cancellationToken);
	}

	/// <inheritdoc/>
	public Task<LogListData> GetLogsByDeviceIdAsync(ClaimsPrincipal principal, Guid deviceId, int pageNumber, int pageSize, DateTimeOffset? startTime = null, DateTimeOffset? endTime = null, CancellationToken cancellationToken = default) =>
		GetLogsByDeviceIdAsync(CreateQuerySession(principal), deviceId, pageNumber, pageSize, startTime, endTime, cancellationToken);

	/// <inheritdoc/>
	public Task<LogListData> GetLogsByDeviceIdAsync(DeviceStatusQuerySession session, Guid deviceId, int pageNumber, int pageSize, DateTimeOffset? startTime = null, DateTimeOffset? endTime = null, CancellationToken cancellationToken = default) {
		// 构建当前可读取的日志范围，并应用设备 ID 和时间范围筛选
		var filteredLogs = BuildAccessibleLogQuery(session)
			.WhereDeviceId(deviceId)
			.WhereLogTimeInRange(startTime, endTime);

		return QueryLogPageAsync(session, filteredLogs, pageNumber, pageSize, cancellationToken);
	}

	/// <inheritdoc/>
	public Task<OnlineLogData?> GetOnlineLogByIdAsync(ClaimsPrincipal principal, long onlineLogId, CancellationToken cancellationToken = default) =>
		GetOnlineLogByIdAsync(CreateQuerySession(principal), onlineLogId, cancellationToken);

	/// <inheritdoc/>
	public Task<OnlineLogData?> GetOnlineLogByIdAsync(DeviceStatusQuerySession session, long onlineLogId, CancellationToken cancellationToken = default) {
		// 构建当前可读取的日志范围，并应用日志 ID 筛选
		var filteredLogs = BuildAccessibleLogQuery(session)
			.Where(log => log.OnlineLogId == onlineLogId);

		// 查询日志数据，日志不存在或无权读取时返回 null
		return MapLogsToData(filteredLogs).SingleOrDefaultAsync(cancellationToken);
	}

	/// <inheritdoc/>
	public Task<List<OnlineLogData>> GetLogSliceByDeviceNameAsync(DeviceStatusQuerySession session, string deviceName, int take, CancellationToken cancellationToken = default) {
		var deviceNameLookup = CreateDeviceNameLookup(deviceName);

		// 标准化查询数量
		var normalizedTake = PaginationData.NormalizePageSize(take, MaxLogQueryCount);

		// 构建当前可读取的日志范围，并应用设备名称筛选
		var filteredLogs = BuildAccessibleLogQuery(session)
			.WhereDeviceName(deviceNameLookup);

		return BuildLogSliceQuery(filteredLogs, 0, normalizedTake).ToListAsync(cancellationToken);
	}

	/// <inheritdoc/>
	public Task<List<OnlineLogData>> GetLogSliceByDeviceIdAsync(DeviceStatusQuerySession session, Guid deviceId, int take, CancellationToken cancellationToken = default) {
		// 标准化查询数量
		var normalizedTake = PaginationData.NormalizePageSize(take, MaxLogQueryCount);

		// 构建当前可读取的日志范围，并应用设备 ID 筛选
		var filteredLogs = BuildAccessibleLogQuery(session)
			.WhereDeviceId(deviceId);

		return BuildLogSliceQuery(filteredLogs, 0, normalizedTake).ToListAsync(cancellationToken);
	}

	/// <inheritdoc/>
	public IAsyncEnumerable<OnlineLogData> GetLogsForExport(ClaimsPrincipal principal, string? deviceKeyword, bool exactDeviceMatch, DateTimeOffset? startTime, DateTimeOffset? endTime, int count) {
		ValidateExportCount(count);

		// 按设备和时间范围筛选当前可读取的日志
		var filteredLogs = BuildLogSearchQuery(CreateQuerySession(principal), deviceKeyword, exactDeviceMatch)
			.WhereLogTimeInRange(startTime, endTime);

		// 按列表顺序构建前 count 条日志的导出查询
		return BuildLogSliceQuery(filteredLogs, 0, count).AsAsyncEnumerable();
	}

	/// <summary>
	/// 按设备名称或显示名称构建当前主体的日志查询
	/// </summary>
	/// <param name="session">查询会话</param>
	/// <param name="deviceKeyword">设备名称或显示名称筛选关键字</param>
	/// <param name="exactDeviceMatch">是否按设备名称精确匹配</param>
	/// <returns>已应用权限和设备筛选的日志查询</returns>
	private IQueryable<OnlineLog> BuildLogSearchQuery(DeviceStatusQuerySession session, string? deviceKeyword, bool exactDeviceMatch) {
		var accessibleLogs = BuildAccessibleLogQuery(session);

		// 精确匹配仅匹配设备名称，关键字匹配同时检索设备名称和显示名称
		return exactDeviceMatch && !string.IsNullOrWhiteSpace(deviceKeyword)
			? accessibleLogs.WhereDeviceName(CreateDeviceNameLookup(deviceKeyword))
			: accessibleLogs.WhereDeviceMatches(IdentitySearchTerm.Create(deviceKeyword, lookupNormalizer));
	}

	/// <summary>
	/// 统计筛选结果并查询指定页的日志
	/// </summary>
	/// <param name="session">查询会话</param>
	/// <param name="filteredLogs">已应用全部筛选条件的日志查询</param>
	/// <param name="pageNumber">页码</param>
	/// <param name="pageSize">每页数量</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务，任务结果为日志列表页数据</returns>
	private static async Task<LogListData> QueryLogPageAsync(
		DeviceStatusQuerySession session,
		IQueryable<OnlineLog> filteredLogs,
		int pageNumber,
		int pageSize,
		CancellationToken cancellationToken) {
		// 统计查询范围内的日志总量，并按实际总页数纠正页码
		var totalCount = await filteredLogs.CountAsync(cancellationToken);
		var pagination = PaginationData.Create(totalCount, pageNumber, pageSize, MaxLogQueryCount);

		// 查询当前页的日志列表
		var logs = await BuildLogSliceQuery(
			filteredLogs,
			pagination.SkipCount,
			pagination.PageSize)
			.ToListAsync(cancellationToken);

		return new(session.ToData(), pagination, logs);
	}

	/// <summary>
	/// 按偏移量和数量构建日志查询
	/// </summary>
	/// <param name="filteredLogs">已应用全部筛选条件的日志查询</param>
	/// <param name="skip">已经规范化的跳过数量</param>
	/// <param name="take">已经规范化的查询数量</param>
	/// <returns>已排序和投影的日志查询</returns>
	private static IQueryable<OnlineLogData> BuildLogSliceQuery(IQueryable<OnlineLog> filteredLogs, int skip, int take) =>
		// 按日志 ID 降序截取指定范围的日志
		MapLogsToData(filteredLogs.OrderByDescending(log => log.OnlineLogId).Skip(skip).Take(take));

	/// <summary>
	/// 将在线日志查询投影为日志数据查询
	/// </summary>
	/// <param name="logs">在线日志查询</param>
	/// <returns>日志数据查询</returns>
	private static IQueryable<OnlineLogData> MapLogsToData(IQueryable<OnlineLog> logs) =>
		logs.Select(log => new OnlineLogData(
			log.OnlineLogId,
			log.DeviceId,
			log.Device.DeviceName,
			log.Device.DisplayName,
			log.LogTime,
			log.ReportedAddresses,
			log.ReporterRemoteAddress,
			log.SubmitterKind,
			log.SubmittedByUserId,
			log.SubmittedByUser == null ? null : log.SubmittedByUser.UserName,
			log.SubmittedByUser == null ? null : log.SubmittedByUser.DisplayName,
			log.Message));

	/// <summary>
	/// 基于查询会话构建日志可读取范围查询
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