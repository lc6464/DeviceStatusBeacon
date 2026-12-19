namespace DeviceStatusBeacon.Services;

public sealed partial class AccessAdministrationService {
	/// <summary>
	/// 按当前范围与目标范围的差异更新用户设备授权关系
	/// </summary>
	/// <remarks>
	/// 调用方须在同一事务内读取当前授权、校验原始集合并保存关系变更。新建用户时无需校验原始集合。
	/// 本方法只标记关系变更。撤销有限查询用户的授权时，调用方还须在提交前按目标集合裁剪凭据。
	/// </remarks>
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
		// 计算待移除和新增的设备 ID，两侧集合均已去重
		var removedDeviceIds = currentDeviceIds.Where(id => !requestedDeviceIds.Contains(id)).ToList();
		var addedDeviceIds = requestedDeviceIds.Where(id => !currentDeviceIds.Contains(id)).ToList();

		// 先校验所有新增设备是否存在，避免校验失败时留下部分关系变更
		if (addedDeviceIds.Count > 0) {
			var existingAddedDeviceCount = await dbContext.Devices
				.AsNoTracking()
				.CountAsync(device => addedDeviceIds.Contains(device.DeviceId), cancellationToken);
			if (existingAddedDeviceCount != addedDeviceIds.Count) {
				throw new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, "授权设备范围包含不存在的设备");
			}
		}

		// 批量标记待移除的用户授权关系，交由调用方与新增关系一并保存
		if (removedDeviceIds.Count > 0) {
			// 查询待移除的授权关系并通过 RemoveRange 标记删除
			// ExecuteDeleteAsync 不会同步已跟踪的关系，重新授权同一设备时可能发生复合主键跟踪冲突
			var removedAuthorizations = await dbContext.DeviceUsers
				.Where(authorization => authorization.AuthorizedUsersId == userId
					&& removedDeviceIds.Contains(authorization.AuthorizedDevicesDeviceId))
				.ToListAsync(cancellationToken);
			dbContext.DeviceUsers.RemoveRange(removedAuthorizations);
		}

		// 为用户建立新增的设备授权关系
		foreach (var deviceId in addedDeviceIds) {
			dbContext.DeviceUsers.Add(new DeviceUser {
				AuthorizedDevicesDeviceId = deviceId,
				AuthorizedUsersId = userId
			});
		}

		return removedDeviceIds.Count > 0;
	}

	/// <summary>
	/// 更新 API 凭据授权设备列表
	/// </summary>
	/// <remarks>
	/// 调用方须在同一事务内读取所属用户角色、校验凭据角色并调用本方法。
	/// 本方法校验新增设备并标记关系变更，由调用方保存变更并提交事务。
	/// </remarks>
	/// <param name="apiCredentialId">API 凭据 ID</param>
	/// <param name="owner">API 凭据所属用户摘要</param>
	/// <param name="authorizedDeviceIds">目标授权设备 ID 集合，null 按空集合处理</param>
	/// <param name="isNewApiCredential">是否为新建凭据，新建时跳过现有授权查询</param>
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
				// 将候选设备限定在有限查询用户当前获授权的设备范围内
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

		// 为凭据建立新增的设备授权关系
		foreach (var addedDeviceId in addedDeviceIds) {
			dbContext.ApiCredentialDevices.Add(new ApiCredentialDevice {
				AuthorizedApiCredentialsApiCredentialId = apiCredentialId,
				AuthorizedDevicesDeviceId = addedDeviceId
			});
		}
	}
}