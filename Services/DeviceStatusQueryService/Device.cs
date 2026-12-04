using System.Security.Claims;

namespace DeviceStatusBeacon.Services;

public sealed partial class DeviceStatusQueryService {
	/// <inheritdoc/>
	public async Task<DeviceListData> GetDevicesAsync(ClaimsPrincipal principal, string? searchTerm, int pageNumber, int pageSize, CancellationToken cancellationToken = default) =>
		await GetDevicesAsync(CreateQuerySessionAsync(principal), searchTerm, pageNumber, pageSize, cancellationToken);

	/// <inheritdoc/>
	public async Task<DeviceListData> GetDevicesAsync(DeviceStatusQuerySession session, string? searchTerm, int pageNumber, int pageSize, CancellationToken cancellationToken = default) {
		// 标准化分页选项
		var normalizedPageNumber = NormalizePageNumber(pageNumber);
		var normalizedPageSize = NormalizePageSize(pageSize, 1, MaxDeviceQueryCount);

		// 构建当前可读取的设备范围，并应用关键字筛选
		var deviceSearchTerm = IdentitySearchTerm.Create(searchTerm, lookupNormalizer);
		var filteredDevices = BuildAccessibleDeviceQuery(session)
			.WhereMatches(deviceSearchTerm);

		// 统计查询范围内的设备总量，并按实际总页数纠正页码
		var totalCount = await filteredDevices.CountAsync(cancellationToken);
		normalizedPageNumber = NormalizePageNumberForTotalCount(normalizedPageNumber, normalizedPageSize, totalCount);

		// 查询当前页的设备列表
		var devices = await QueryDevicesPageAsync(
			filteredDevices,
			CalculateSkipCount(normalizedPageNumber, normalizedPageSize),
			normalizedPageSize,
			sortByNormalizedDeviceName: false,
			cancellationToken);

		return new(
			session.ToData(),
			new(totalCount, normalizedPageNumber, normalizedPageSize),
			devices);
	}

	/// <inheritdoc/>
	public async Task<IReadOnlyCollection<DeviceSummary>> GetDeviceSliceAsync(DeviceStatusQuerySession session, string? searchTerm, int take, bool sortByNormalizedDeviceName = false, CancellationToken cancellationToken = default) {
		// 标准化查询数量
		var normalizedTake = NormalizePageSize(take, 1, MaxDeviceQueryCount);

		// 构建当前可读取的设备范围，并应用关键字筛选
		var deviceSearchTerm = IdentitySearchTerm.Create(searchTerm, lookupNormalizer);
		var filteredDevices = BuildAccessibleDeviceQuery(session)
			.WhereMatches(deviceSearchTerm);

		return await QueryDevicesPageAsync(
			filteredDevices,
			0,
			normalizedTake,
			sortByNormalizedDeviceName,
			cancellationToken);
	}

	/// <inheritdoc/>
	public async Task<DeviceSummary?> GetDeviceByNameAsync(DeviceStatusQuerySession session, string deviceName, CancellationToken cancellationToken = default) {
		var deviceNameLookup = CreateDeviceNameLookup(deviceName);

		// 构建当前可读取的设备范围，并应用设备名称筛选
		var filteredDevices = BuildAccessibleDeviceQuery(session)
			.WhereDeviceName(deviceNameLookup);

		// 显式查询单个设备
		return await MapDevicesToSummary(filteredDevices)
			.SingleOrDefaultAsync(cancellationToken);
	}

	/// <inheritdoc/>
	public async Task<DeviceSummary?> GetDeviceByIdAsync(DeviceStatusQuerySession session, Guid deviceId, CancellationToken cancellationToken = default) {
		// 构建当前可读取的设备范围，并应用设备 ID 筛选
		var filteredDevices = BuildAccessibleDeviceQuery(session)
			.WhereDeviceId(deviceId);

		// 显式查询单个设备
		return await MapDevicesToSummary(filteredDevices)
			.SingleOrDefaultAsync(cancellationToken);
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

	/// <summary>
	/// 查询设备分页数据。
	/// </summary>
	/// <param name="devices">已应用全部过滤的设备查询</param>
	/// <param name="skip">已经规范化的跳过数量</param>
	/// <param name="take">已经规范化的查询数量</param>
	/// <param name="sortByNormalizedDeviceName">是否按标准化设备名称升序排序</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务，任务结果为设备列表</returns>
	private static async Task<IReadOnlyCollection<DeviceSummary>> QueryDevicesPageAsync(
		IQueryable<Device> devices,
		int skip,
		int take,
		bool sortByNormalizedDeviceName,
		CancellationToken cancellationToken) {
		// 按指定方式排序、投影并执行查询
		var orderedDevices = sortByNormalizedDeviceName
			? devices.OrderBy(device => device.NormalizedDeviceName)
			: devices
				.OrderByDescending(device => device.LatestLogTime)
				.ThenBy(device => device.NormalizedDeviceName);

		var devicesToReturn = orderedDevices.Skip(skip).Take(take);

		return await MapDevicesToSummary(devicesToReturn)
			.ToListAsync(cancellationToken);
	}

	/// <summary>
	/// 将设备查询投影为设备摘要查询。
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
			device.LatestReporterRemoteAddress
		));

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