namespace DeviceStatusBeacon.Services;

public sealed partial class AccessAdministrationService {
	/// <inheritdoc/>
	public Task SetUserRoleAsync(Guid userId, SetUserRoleCommand command, Guid? executingUserId = null, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		return SetUserRoleAsync(() => FindUserByIdAsync(userId), command, executingUserId, cancellationToken);
	}

	/// <inheritdoc/>
	public Task SetUserRoleAsync(string userName, SetUserRoleCommand command, Guid? executingUserId = null, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		return SetUserRoleAsync(() => FindUserByNameAsync(userName), command, executingUserId, cancellationToken);
	}

	/// <inheritdoc/>
	public async Task SetUserAuthorizedDevicesAsync(Guid userId, SetUserAuthorizedDevicesCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		await SetUserAuthorizedDevicesAsync(
			dbContext.Users.WhereUserId(userId),
			command,
			cancellationToken);
	}

	/// <inheritdoc/>
	public async Task SetUserAuthorizedDevicesAsync(string userName, SetUserAuthorizedDevicesCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		var userNameLookup = CreateUserNameLookup(userName);
		await SetUserAuthorizedDevicesAsync(
			dbContext.Users.WhereUserName(userNameLookup),
			command,
			cancellationToken);
	}

	/// <summary>
	/// 更新用户角色及关联的 API 凭据权限范围
	/// </summary>
	/// <param name="findUserAsync">按 ID 或用户名查找目标用户的异步方法</param>
	/// <param name="command">用户角色更新请求</param>
	/// <param name="executingUserId">执行者用户 ID</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	private async Task SetUserRoleAsync(Func<Task<User>> findUserAsync, SetUserRoleCommand command, Guid? executingUserId, CancellationToken cancellationToken) {
		EnsureDefinedRole(command.Role, "无效的用户角色");

		// 在同一事务中查找用户、更新角色并按需收窄凭据权限
		// 这样可以避免根据过期的用户角色判断是否需要收窄权限
		await using var transaction = await dbContext.Database.BeginTransactionAsync(cancellationToken);
		var user = await findUserAsync();
		EnsureNotExecutingUser(user.Id, executingUserId, "不允许修改当前登录用户的角色");

		// 获取当前的用户角色
		var currentRoles = await userManager.GetRolesAsync(user);

		// 当前角色与目标角色相同时直接提交事务并返回
		var targetRoleName = command.Role.ToString();
		if (currentRoles.Count == 1 && currentRoles[0] == targetRoleName) {
			await transaction.CommitAsync(cancellationToken);
			return;
		}

		if (currentRoles.Count > 0) {
			// 移除当前角色
			EnsureIdentitySucceeded(await userManager.RemoveFromRolesAsync(user, currentRoles));
		}

		// 将用户添加到目标角色
		EnsureIdentitySucceeded(await userManager.AddToRoleAsync(user, targetRoleName));

		// 收窄相应的全部 API 凭据的权限范围（如果有的话），以匹配用户的新角色
		// 原先不存在角色、原先的角色有误、角色降级这三种情况下需要进行权限范围的收窄
		if (currentRoles.Count == 0 || !PrincipalRole.TryParse(currentRoles[0], out var currentRole) || command.Role < currentRole) {
			await ShrinkApiCredentialScopesAsync(user.Id, command.Role, cancellationToken);
		}

		await transaction.CommitAsync(cancellationToken);
	}

	/// <summary>
	/// 更新用户的授权设备及关联凭据的权限范围
	/// </summary>
	/// <param name="users">已经限定目标用户范围的用户查询</param>
	/// <param name="command">用户授权设备更新请求</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	private async Task SetUserAuthorizedDevicesAsync(IQueryable<User> users, SetUserAuthorizedDevicesCommand command, CancellationToken cancellationToken) {
		// 在同一事务内校验原始授权、更新用户设备关系并按需裁剪凭据
		await using var transaction = await dbContext.Database.BeginTransactionAsync(cancellationToken);

		var user = await users
			.Select(entity => new {
				entity.Id,
				RoleName = entity.UserRoles.Select(userRole => userRole.Role.Name).SingleOrDefault()
			})
			.SingleOrDefaultAsync(cancellationToken)
			?? throw new AccessAdministrationException(StatusCodes.Status404NotFound, "未找到指定的用户");

		var userRole = PrincipalRole.TryParse(user.RoleName, out var parsedRole)
			? parsedRole
			: throw new AccessAdministrationException(StatusCodes.Status409Conflict, "目标用户未正确设置角色");

		var currentDeviceIds = await dbContext.DeviceUsers
			.AsNoTracking()
			.Where(link => link.AuthorizedUsersId == user.Id)
			.Select(link => link.AuthorizedDevicesDeviceId)
			.ToHashSetAsync(cancellationToken);

		var authorizedDeviceIds = command.AuthorizedDeviceIds.ToHashSet();

		// 当前授权已符合目标时直接返回成功，避免响应丢失后重试导致重复写入
		if (currentDeviceIds.SetEquals(authorizedDeviceIds)) {
			await transaction.CommitAsync(cancellationToken);
			return;
		}

		// 只有仍需修改时才校验原始范围，防止旧页面覆盖其他管理员已保存的授权
		if (!currentDeviceIds.SetEquals(command.OriginalAuthorizedDeviceIds)) {
			throw new AccessAdministrationException(StatusCodes.Status409Conflict, "该用户的设备授权已发生变化，请重新加载后再进行修改");
		}

		var hasRemovedDevices = await UpdateAuthorizedDeviceLinksAsync(user.Id, currentDeviceIds, authorizedDeviceIds, cancellationToken);

		// 撤销有限查询用户的授权时，按目标设备集合裁剪凭据并一并保存关系变更
		// 仅新增授权不会缩小用户的可见范围，高权限用户的预设授权在角色降级时再检查
		if (hasRemovedDevices && userRole == PrincipalRole.LimitedQuery) {
			await ShrinkApiCredentialScopesAsync(user.Id, userRole, authorizedDeviceIds, cancellationToken);
		} else {
			await dbContext.SaveChangesAsync(cancellationToken);
		}

		await transaction.CommitAsync(cancellationToken);
	}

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
}