using System.Security.Claims;

namespace DeviceStatusBeacon.Services;

public sealed partial class DeviceStatusQueryService {
	/// <inheritdoc/>
	public Task<DeviceListData> GetDevicesAsync(ClaimsPrincipal principal, string? searchTerm, int pageNumber, int pageSize, CancellationToken cancellationToken = default) =>
		GetDevicesAsync(CreateQuerySessionAsync(principal), searchTerm, pageNumber, pageSize, cancellationToken);

	/// <inheritdoc/>
	public async Task<DeviceListData> GetDevicesAsync(DeviceStatusQuerySession session, string? searchTerm, int pageNumber, int pageSize, CancellationToken cancellationToken = default) {
		// 构建当前可读取的设备范围，并应用关键字筛选
		var filteredDevices = BuildDeviceSearchQuery(session, searchTerm);

		// 统计查询范围内的设备总量，并按实际总页数纠正页码
		var totalCount = await filteredDevices.CountAsync(cancellationToken);
		var pagination = PaginationData.Create(totalCount, pageNumber, pageSize, MaxDeviceQueryCount);

		// 查询当前页的设备列表
		var devices = await QueryDeviceSliceAsync(
			filteredDevices,
			pagination.SkipCount,
			pagination.PageSize,
			sortByNormalizedDeviceName: false,
			cancellationToken);

		return new(
			session.ToData(),
			pagination,
			devices);
	}

	/// <inheritdoc/>
	public Task<List<DeviceSummary>> GetDeviceSliceAsync(DeviceStatusQuerySession session, string? searchTerm, int take, bool sortByNormalizedDeviceName = false, CancellationToken cancellationToken = default) {
		// 标准化查询数量
		var normalizedTake = PaginationData.NormalizePageSize(take, MaxDeviceQueryCount);

		// 构建当前可读取的设备范围，并应用关键字筛选
		var filteredDevices = BuildDeviceSearchQuery(session, searchTerm);

		return QueryDeviceSliceAsync(filteredDevices, 0, normalizedTake, sortByNormalizedDeviceName, cancellationToken);
	}

	/// <inheritdoc/>
	public Task<DeviceSummary?> GetDeviceByNameAsync(DeviceStatusQuerySession session, string deviceName, CancellationToken cancellationToken = default) {
		var deviceNameLookup = CreateDeviceNameLookup(deviceName);

		// 构建当前可读取的设备范围，并应用设备名称筛选
		var filteredDevices = BuildAccessibleDeviceQuery(session)
			.WhereDeviceName(deviceNameLookup);

		// 显式查询单个设备
		return MapDevicesToSummary(filteredDevices).SingleOrDefaultAsync(cancellationToken);
	}

	/// <inheritdoc/>
	public Task<DeviceSummary?> GetDeviceByIdAsync(DeviceStatusQuerySession session, Guid deviceId, CancellationToken cancellationToken = default) {
		// 构建当前可读取的设备范围，并应用设备 ID 筛选
		var filteredDevices = BuildAccessibleDeviceQuery(session)
			.WhereDeviceId(deviceId);

		// 显式查询单个设备
		return MapDevicesToSummary(filteredDevices).SingleOrDefaultAsync(cancellationToken);
	}

	/// <inheritdoc/>
	public async Task<DeviceDetailsData?> GetDeviceDetailsByNameAsync(DeviceStatusQuerySession session, string deviceName, CancellationToken cancellationToken = default) {
		var device = await GetDeviceByNameAsync(session, deviceName, cancellationToken);
		if (device is null) {
			return null;
		}

		var recentLogs = await GetLogsByDeviceIdAsync(
			session,
			device.DeviceId,
			DeviceDetailsRecentLogCount,
			cancellationToken);

		return new(device, recentLogs);
	}

	/// <inheritdoc/>
	public async Task<DeviceDetailsData?> GetDeviceDetailsByIdAsync(DeviceStatusQuerySession session, Guid deviceId, CancellationToken cancellationToken = default) {
		var device = await GetDeviceByIdAsync(session, deviceId, cancellationToken);
		if (device is null) {
			return null;
		}

		var recentLogs = await GetLogsByDeviceIdAsync(
			session,
			device.DeviceId,
			DeviceDetailsRecentLogCount,
			cancellationToken);

		return new(device, recentLogs);
	}

	/// <inheritdoc/>
	public Task<List<DeviceSummary>> GetDevicesForExportAsync(ClaimsPrincipal principal, string? searchTerm, int count, CancellationToken cancellationToken = default) {
		ValidateExportCount(count);

		// 按设备列表顺序读取筛选结果中的前 count 台设备
		var filteredDevices = BuildDeviceSearchQuery(CreateQuerySessionAsync(principal), searchTerm);

		return QueryDeviceSliceAsync(filteredDevices, 0, count, sortByNormalizedDeviceName: false, cancellationToken);
	}

	/// <summary>
	/// 构建当前主体按关键字筛选的设备查询
	/// </summary>
	/// <param name="session">查询会话</param>
	/// <param name="searchTerm">设备名称或显示名称筛选关键字</param>
	/// <returns>已应用权限和关键字筛选的设备查询</returns>
	private IQueryable<Device> BuildDeviceSearchQuery(DeviceStatusQuerySession session, string? searchTerm) =>
		BuildAccessibleDeviceQuery(session).WhereMatches(IdentitySearchTerm.Create(searchTerm, lookupNormalizer));

	/// <summary>
	/// 按偏移量和数量读取设备
	/// </summary>
	/// <param name="filteredDevices">已应用全部过滤的设备查询</param>
	/// <param name="skip">已经规范化的跳过数量</param>
	/// <param name="take">已经规范化的查询数量</param>
	/// <param name="sortByNormalizedDeviceName">是否按标准化设备名称升序排序</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务，任务结果为设备列表</returns>
	private static Task<List<DeviceSummary>> QueryDeviceSliceAsync(
		IQueryable<Device> filteredDevices,
		int skip,
		int take,
		bool sortByNormalizedDeviceName,
		CancellationToken cancellationToken) {
		// 按指定方式排序、投影并执行查询
		var orderedDevices = sortByNormalizedDeviceName
			? filteredDevices.OrderBy(device => device.NormalizedDeviceName)
			: filteredDevices
				.OrderByDescending(device => device.LatestLogTime)
				.ThenBy(device => device.NormalizedDeviceName);

		var deviceSlice = orderedDevices.Skip(skip).Take(take);

		return MapDevicesToSummary(deviceSlice).ToListAsync(cancellationToken);
	}

	/// <summary>
	/// 将设备查询投影为设备摘要查询
	/// </summary>
	/// <param name="devices">设备查询</param>
	/// <returns>设备摘要查询</returns>
	private static IQueryable<DeviceSummary> MapDevicesToSummary(IQueryable<Device> devices) =>
		devices.Select(device => new DeviceSummary(
			device.DeviceId,
			device.DeviceName,
			device.DisplayName,
			device.Enabled,
			device.LatestLogTime,
			device.LatestReportedAddresses,
			device.LatestReporterRemoteAddress));

	/// <summary>
	/// 基于查询会话构建设备可读取范围查询。
	/// </summary>
	/// <param name="session">查询会话</param>
	/// <returns>设备可读取范围查询</returns>
	private IQueryable<Device> BuildAccessibleDeviceQuery(DeviceStatusQuerySession session) {
		var devices = dbContext.Devices.AsNoTracking();

		return session.Role.GetDeviceQueryScope() switch {
			// 全量查询权限，返回完整查询
			PrincipalQueryScope.Full => devices,

			// 具备有限查询权限时，根据授权主体类型应用对应的设备授权关系
			PrincipalQueryScope.Limited => session.PrincipalKind switch {
				// 用户主体，返回已授权给该用户的设备
				DeviceStatusQueryPrincipalKind.User =>
					devices.Where(device => device.AuthorizedUsers.Any(user => user.Id == session.PrincipalId)),

				// API 凭据主体，返回已授权给该 API 凭据的设备
				DeviceStatusQueryPrincipalKind.ApiCredential =>
					devices.Where(device => device.AuthorizedApiCredentials.Any(credential => credential.ApiCredentialId == session.PrincipalId)),

				// 其他主体类型不具备有限查询权限，返回空查询
				_ => devices.Where(_ => false)
			},

			// 无查询权限，返回空查询
			_ => devices.Where(_ => false)
		};
	}
}