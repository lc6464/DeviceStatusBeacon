namespace DeviceStatusBeacon.Services;

public sealed partial class AccessAdministrationService {
	/// <summary>
	/// 按当前范围与目标范围的差异更新用户设备授权关系
	/// </summary>
	/// <remarks>调用方负责在同一事务内读取当前范围、检查并发修改及保存变更</remarks>
	/// <param name="userId">用户 ID</param>
	/// <param name="currentDeviceIds">数据库中已授权的设备 ID 集合，新建用户时为空集合</param>
	/// <param name="requestedDeviceIds">需要保存的完整授权设备 ID 集合</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务，任务结果为是否移除了现有授权</returns>
	private async Task<bool> UpdateAuthorizedDeviceLinksAsync(
		Guid userId,
		HashSet<Guid> currentDeviceIds,
		HashSet<Guid> requestedDeviceIds,
		CancellationToken cancellationToken) {
		// 两侧均已去重，直接用对方的集合判断是否存在，差异列表无需再次去重
		var removedDeviceIds = currentDeviceIds.Where(id => !requestedDeviceIds.Contains(id)).ToList();
		var addedDeviceIds = requestedDeviceIds.Where(id => !currentDeviceIds.Contains(id)).ToList();

		// 先校验新增目标设备存在，再更新中间表；否则业务异常后会留下被局部修改的跟踪状态
		if (addedDeviceIds.Count > 0) {
			var existingAddedDeviceCount = await dbContext.Devices
				.AsNoTracking()
				.Where(device => addedDeviceIds.Contains(device.DeviceId))
				.CountAsync(cancellationToken);
			if (existingAddedDeviceCount != addedDeviceIds.Count) {
				throw new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, "授权设备范围包含不存在的设备");
			}
		}

		// 先移除被裁剪的授权设备
		if (removedDeviceIds.Count > 0) {
			// 同一 DbContext 可能已跟踪授权关系，ExecuteDeleteAsync 不会同步跟踪状态和导航集合
			// 通过 RemoveRange 统一保存，避免撤销后重新授权同一设备时发生复合主键跟踪冲突
			var removedAuthorizations = await dbContext.DeviceUsers
				.Where(authorization => authorization.AuthorizedUsersId == userId
					&& removedDeviceIds.Contains(authorization.AuthorizedDevicesDeviceId))
				.ToListAsync(cancellationToken);
			dbContext.DeviceUsers.RemoveRange(removedAuthorizations);
		}

		// 再新增新的授权设备
		foreach (var deviceId in addedDeviceIds) {
			dbContext.DeviceUsers.Add(new DeviceUser {
				AuthorizedDevicesDeviceId = deviceId,
				AuthorizedUsersId = userId
			});
		}

		return removedDeviceIds.Count > 0;
	}

	/// <summary>
	/// 更新 API 凭据授权设备列表。
	/// </summary>
	/// <param name="apiCredentialId">API 凭据 ID</param>
	/// <param name="owner">API 凭据所属用户摘要</param>
	/// <param name="authorizedDeviceIds">新的授权设备 ID 列表</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	private async Task UpdateApiCredentialDeviceLinksAsync(
		Guid apiCredentialId,
		ApiCredentialOwner owner,
		IReadOnlyCollection<Guid>? authorizedDeviceIds,
		bool isNewApiCredential,
		CancellationToken cancellationToken) {
		var requestedDeviceIds = authorizedDeviceIds?.ToHashSet() ?? [];

		// 取出当前 API 凭据授权设备 ID 列表
		var currentDeviceIds = isNewApiCredential
			? []
			: await dbContext.ApiCredentialDevices
			.AsNoTracking()
			.Where(authorization => authorization.AuthorizedApiCredentialsApiCredentialId == apiCredentialId)
			.Select(authorization => authorization.AuthorizedDevicesDeviceId)
			.ToHashSetAsync(cancellationToken);

		// 计算需要移除和新增的授权设备 ID
		var removedDeviceIds = currentDeviceIds.Except(requestedDeviceIds).ToHashSet();
		var addedDeviceIds = requestedDeviceIds.Except(currentDeviceIds).ToHashSet();

		// 先校验新增授权设备完整存在且没有超过所属用户范围，再更新中间表
		if (addedDeviceIds.Count > 0) {
			var devicesQuery = dbContext.Devices
				.AsNoTracking()
				.Where(device => addedDeviceIds.Contains(device.DeviceId));
			if (owner.Role == PrincipalRole.LimitedQuery) {
				// LimitedQuery 用户创建的凭据只能授权该用户自己已经可访问的设备
				devicesQuery = devicesQuery.Where(device => device.AuthorizedUsers.Any(user => user.Id == owner.UserId));
			}

			var existingAddedDeviceCount = await devicesQuery.CountAsync(cancellationToken);
			if (existingAddedDeviceCount != addedDeviceIds.Count) {
				throw new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, "API 凭据授权设备范围包含不存在或所属用户不可访问的设备");
			}
		}

		// 先移除被裁剪的授权设备
		if (removedDeviceIds.Count > 0) {
			var removedAuthorizations = await dbContext.ApiCredentialDevices
				.Where(authorization => authorization.AuthorizedApiCredentialsApiCredentialId == apiCredentialId
					&& removedDeviceIds.Contains(authorization.AuthorizedDevicesDeviceId))
				.ToListAsync(cancellationToken);
			dbContext.ApiCredentialDevices.RemoveRange(removedAuthorizations);
		}

		// 再新增新的授权设备
		foreach (var addedDeviceId in addedDeviceIds) {
			dbContext.ApiCredentialDevices.Add(new ApiCredentialDevice {
				AuthorizedApiCredentialsApiCredentialId = apiCredentialId,
				AuthorizedDevicesDeviceId = addedDeviceId
			});
		}
	}
}