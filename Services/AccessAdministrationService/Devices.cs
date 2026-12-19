namespace DeviceStatusBeacon.Services;

public sealed partial class AccessAdministrationService {
	/// <inheritdoc/>
	public async Task SetDeviceAuthorizedUsersAsync(Guid deviceId, SetDeviceAuthorizedUsersCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		await SetDeviceAuthorizedUsersAsync(
			dbContext.Devices.WhereDeviceId(deviceId),
			command,
			cancellationToken);
	}

	/// <inheritdoc/>
	public async Task SetDeviceAuthorizedUsersAsync(string deviceName, SetDeviceAuthorizedUsersCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		var deviceNameLookup = CreateDeviceNameLookup(deviceName);
		await SetDeviceAuthorizedUsersAsync(
			dbContext.Devices.WhereDeviceName(deviceNameLookup),
			command,
			cancellationToken);
	}

	/// <summary>
	/// 更新设备的授权用户及关联凭据的权限范围
	/// </summary>
	/// <param name="devices">已经限定目标设备范围的设备查询</param>
	/// <param name="command">设备授权用户更新请求</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	private async Task SetDeviceAuthorizedUsersAsync(IQueryable<Device> devices, SetDeviceAuthorizedUsersCommand command, CancellationToken cancellationToken) {
		// 在同一事务内更新设备的授权用户并收窄被移除用户的凭据权限
		// 裁剪失败时一并回滚授权关系变更，避免凭据访问已撤权的设备
		await using var transaction = await dbContext.Database.BeginTransactionAsync(cancellationToken);

		// 只读取目标设备 ID，授权关系后续直接通过 DeviceUser 中间表处理
		var device = await devices
			.Select(entity => new { entity.DeviceId })
			.SingleOrDefaultAsync(cancellationToken)
			?? throw new AccessAdministrationException(StatusCodes.Status404NotFound, "未找到指定的设备");
		var deviceId = device.DeviceId;

		var currentUserIds = await dbContext.DeviceUsers
			.AsNoTracking()
			.Where(link => link.AuthorizedDevicesDeviceId == deviceId)
			.Select(link => link.AuthorizedUsersId)
			.ToHashSetAsync(cancellationToken);

		var authorizedUserIds = command.AuthorizedUserIds.ToHashSet();

		// 当前授权已符合目标时直接返回成功，避免响应丢失后重试导致重复写入
		if (currentUserIds.SetEquals(authorizedUserIds)) {
			await transaction.CommitAsync(cancellationToken);
			return;
		}

		// 只有仍需修改时才校验原始范围，防止旧页面覆盖从设备侧或用户侧保存的授权变更
		if (!currentUserIds.SetEquals(command.OriginalAuthorizedUserIds)) {
			throw new AccessAdministrationException(StatusCodes.Status409Conflict, "该设备的用户授权已发生变化，请重新加载后再进行修改");
		}

		// 计算待移除和新增的用户 ID，两侧集合均已去重
		var removedUserIds = currentUserIds.Where(id => !authorizedUserIds.Contains(id)).ToList();
		var addedUserIds = authorizedUserIds.Where(id => !currentUserIds.Contains(id)).ToList();

		// 先校验所有新增用户是否存在，避免校验失败时留下部分关系变更
		if (addedUserIds.Count > 0) {
			var existingAddedUserCount = await dbContext.Users
				.AsNoTracking()
				.CountAsync(user => addedUserIds.Contains(user.Id), cancellationToken);
			if (existingAddedUserCount != addedUserIds.Count) {
				throw new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, "授权用户范围包含不存在的用户");
			}
		}

		// 先删除被移除的授权关系
		if (removedUserIds.Count > 0) {
			var removedAuthorizations = await dbContext.DeviceUsers
				.Where(authorization => authorization.AuthorizedDevicesDeviceId == deviceId
					&& removedUserIds.Contains(authorization.AuthorizedUsersId))
				.ToListAsync(cancellationToken);
			dbContext.DeviceUsers.RemoveRange(removedAuthorizations);
		}

		// 为设备建立新增的用户授权关系
		foreach (var addedUserId in addedUserIds) {
			dbContext.DeviceUsers.Add(new DeviceUser {
				AuthorizedDevicesDeviceId = deviceId,
				AuthorizedUsersId = addedUserId
			});
		}

		// 先保存设备授权关系的变更，供后续裁剪查询撤权后的设备范围
		await dbContext.SaveChangesAsync(cancellationToken);

		if (removedUserIds.Count > 0) {
			// 仅检查被移除用户的凭据，新增授权不会缩小用户的可见范围
			await ShrinkRemovedLimitedQueryUsersAsync(removedUserIds, cancellationToken);
		}

		await transaction.CommitAsync(cancellationToken);
	}

	/// <summary>
	/// 收窄设备撤权后有限查询用户的 API 凭据权限范围
	/// </summary>
	/// <remarks>
	/// 调用方须在同一事务内先保存 DeviceUser 变更，再调用本方法，待裁剪完成后提交事务。
	/// 本方法从数据库读取撤权后的剩余授权，尚未保存的关系变更不会反映在查询结果中。
	/// </remarks>
	/// <param name="removedUserIds">被移除的用户 ID 列表</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	private async Task ShrinkRemovedLimitedQueryUsersAsync(IReadOnlyCollection<Guid> removedUserIds, CancellationToken cancellationToken) {
		// 先读取被移除用户的角色，只有 LimitedQuery 用户的访问范围受 AuthorizedDevices 限制
		// 其他角色的设备授权列表只是预置配置，不应因为从单个设备移除就裁剪其凭据
		var removedUsers = await dbContext.Users
			.AsNoTracking()
			.Where(user => removedUserIds.Contains(user.Id))
			.Select(user => new {
				user.Id,
				RoleName = user.UserRoles.Select(userRole => userRole.Role.Name).SingleOrDefault()
			})
			.ToListAsync(cancellationToken);

		List<Guid> limitedQueryUserIds = [];
		foreach (var removedUser in removedUsers) {
			if (!PrincipalRole.TryParse(removedUser.RoleName, out var role)) {
				throw new AccessAdministrationException(StatusCodes.Status409Conflict, "被移除的授权用户未正确设置角色");
			}

			if (role != PrincipalRole.LimitedQuery) {
				// 跳过当前不受设备列表限制的用户，待其降级时再裁剪凭据
				continue;
			}

			limitedQueryUserIds.Add(removedUser.Id);
		}

		if (limitedQueryUserIds.Count == 0) {
			// 没有有限查询用户时直接返回，跳过剩余授权和凭据查询
			return;
		}

		// 批量读取各有限查询用户撤权后剩余的授权设备 ID
		// 调用方已保存 DeviceUser 变更，查询结果不再包含当前设备
		var authorizedDeviceIdsByUser = await GetAuthorizedDeviceIdsByUserAsync(limitedQueryUserIds, cancellationToken);

		// 在设备撤权事务中批量收窄这些用户的凭据权限，避免逐个用户查询和保存
		await ShrinkApiCredentialScopesAsync(limitedQueryUserIds, PrincipalRole.LimitedQuery, authorizedDeviceIdsByUser, cancellationToken);
	}

	/// <summary>
	/// 创建设备名称查找条件
	/// </summary>
	/// <param name="value">原始设备名称</param>
	/// <returns>设备名称查找条件</returns>
	private IdentityNameLookup CreateDeviceNameLookup(string value) =>
		IdentityNameLookup.TryCreate(value, lookupNormalizer)
			?? throw new AccessAdministrationException(StatusCodes.Status404NotFound, "未找到指定的设备");
}