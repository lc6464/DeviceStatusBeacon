using System.Security.Claims;

namespace DeviceStatusBeacon.Services;

public sealed partial class DeviceStatusQueryService {
	/// <inheritdoc/>
	public Task<DeviceListData> GetDevicesAsync(ClaimsPrincipal principal, string? searchTerm, int pageNumber, int pageSize, CancellationToken cancellationToken = default) =>
		GetDevicesAsync(CreateQuerySession(principal), searchTerm, pageNumber, pageSize, cancellationToken);

	/// <inheritdoc/>
	public async Task<DeviceListData> GetDevicesAsync(DeviceStatusQuerySession session, string? searchTerm, int pageNumber, int pageSize, CancellationToken cancellationToken = default) {
		// 构建当前可读取的设备范围，并应用关键字筛选
		var filteredDevices = BuildDeviceSearchQuery(session, searchTerm);

		// 统计查询范围内的设备总量，并按实际总页数纠正页码
		var totalCount = await filteredDevices.CountAsync(cancellationToken);
		var pagination = PaginationData.Create(totalCount, pageNumber, pageSize, MaxDeviceQueryCount);

		// 查询当前页的设备列表
		var devices = await BuildDeviceSliceQuery(
			filteredDevices,
			pagination.SkipCount,
			pagination.PageSize,
			sortByNormalizedDeviceName: false)
			.ToListAsync(cancellationToken);

		return new(session.ToData(), pagination, devices);
	}

	/// <inheritdoc/>
	public Task<List<DeviceSummary>> GetDeviceSliceAsync(DeviceStatusQuerySession session, string? searchTerm, int take, bool sortByNormalizedDeviceName = false, CancellationToken cancellationToken = default) {
		// 标准化查询数量
		var normalizedTake = PaginationData.NormalizePageSize(take, MaxDeviceQueryCount);

		// 构建当前可读取的设备范围，并应用关键字筛选
		var filteredDevices = BuildDeviceSearchQuery(session, searchTerm);

		return BuildDeviceSliceQuery(filteredDevices, 0, normalizedTake, sortByNormalizedDeviceName).ToListAsync(cancellationToken);
	}

	/// <inheritdoc/>
	public Task<DeviceSummary?> GetDeviceByNameAsync(DeviceStatusQuerySession session, string deviceName, CancellationToken cancellationToken = default) {
		var deviceNameLookup = CreateDeviceNameLookup(deviceName);

		// 构建当前可读取的设备范围，并应用设备名称筛选
		var filteredDevices = BuildAccessibleDeviceQuery(session)
			.WhereDeviceName(deviceNameLookup);

		// 查询设备摘要，设备不存在或无权读取时返回 null
		return MapDevicesToSummary(filteredDevices).SingleOrDefaultAsync(cancellationToken);
	}

	/// <inheritdoc/>
	public Task<DeviceSummary?> GetDeviceByIdAsync(DeviceStatusQuerySession session, Guid deviceId, CancellationToken cancellationToken = default) {
		// 构建当前可读取的设备范围，并应用设备 ID 筛选
		var filteredDevices = BuildAccessibleDeviceQuery(session)
			.WhereDeviceId(deviceId);

		// 查询设备摘要，设备不存在或无权读取时返回 null
		return MapDevicesToSummary(filteredDevices).SingleOrDefaultAsync(cancellationToken);
	}

	/// <inheritdoc/>
	public async Task<DeviceDetailsData?> GetDeviceDetailsByNameAsync(DeviceStatusQuerySession session, string deviceName, CancellationToken cancellationToken = default) {
		var device = await GetDeviceByNameAsync(session, deviceName, cancellationToken);
		if (device is null) {
			return null;
		}

		// 按设备 ID 查询详情页所需的最近日志
		var recentLogs = await GetLogSliceByDeviceIdAsync(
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

		// 按设备 ID 查询详情页所需的最近日志
		var recentLogs = await GetLogSliceByDeviceIdAsync(
			session,
			device.DeviceId,
			DeviceDetailsRecentLogCount,
			cancellationToken);

		return new(device, recentLogs);
	}

	/// <inheritdoc/>
	public IAsyncEnumerable<DeviceSummary> GetDevicesForExport(ClaimsPrincipal principal, string? searchTerm, int count) {
		ValidateExportCount(count);

		// 按关键字筛选当前可读取的设备
		var filteredDevices = BuildDeviceSearchQuery(CreateQuerySession(principal), searchTerm);

		// 按列表顺序构建前 count 台设备的导出查询
		return BuildDeviceSliceQuery(filteredDevices, 0, count, sortByNormalizedDeviceName: false).AsAsyncEnumerable();
	}

	/// <summary>
	/// 按设备名称或显示名称构建当前主体的设备查询
	/// </summary>
	/// <param name="session">查询会话</param>
	/// <param name="searchTerm">设备名称或显示名称筛选关键字</param>
	/// <returns>已应用权限和关键字筛选的设备查询</returns>
	private IQueryable<Device> BuildDeviceSearchQuery(DeviceStatusQuerySession session, string? searchTerm) =>
		BuildAccessibleDeviceQuery(session).WhereMatches(IdentitySearchTerm.Create(searchTerm, lookupNormalizer));

	/// <summary>
	/// 按偏移量和数量构建设备查询
	/// </summary>
	/// <param name="filteredDevices">已应用全部筛选条件的设备查询</param>
	/// <param name="skip">已经规范化的跳过数量</param>
	/// <param name="take">已经规范化的查询数量</param>
	/// <param name="sortByNormalizedDeviceName">是否按标准化设备名称升序排序</param>
	/// <returns>已排序和投影的设备查询</returns>
	private static IQueryable<DeviceSummary> BuildDeviceSliceQuery(IQueryable<Device> filteredDevices, int skip, int take, bool sortByNormalizedDeviceName) {
		// 按指定方式排序并截取指定范围的设备
		var orderedDevices = sortByNormalizedDeviceName
			? filteredDevices.OrderBy(device => device.NormalizedDeviceName)
			: filteredDevices
				.OrderByDescending(device => device.LatestLogTime)
				.ThenBy(device => device.NormalizedDeviceName);

		var deviceSlice = orderedDevices.Skip(skip).Take(take);

		return MapDevicesToSummary(deviceSlice);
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
	/// 基于查询会话构建设备可读取范围查询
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