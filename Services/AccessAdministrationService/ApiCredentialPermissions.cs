namespace DeviceStatusBeacon.Services;

public sealed partial class AccessAdministrationService {
	/// <summary>
	/// API 凭据所属用户摘要
	/// </summary>
	/// <param name="UserId">用户 ID</param>
	/// <param name="Role">用户角色</param>
	private sealed record ApiCredentialOwner(
		Guid UserId,
		PrincipalRole Role
	);

	/// <summary>
	/// API 凭据管理目标摘要
	/// </summary>
	/// <param name="ApiCredentialId">API 凭据 ID</param>
	/// <param name="Owner">API 凭据所属用户摘要</param>
	/// <param name="Role">API 凭据角色</param>
	private sealed record ApiCredentialTarget(
		Guid ApiCredentialId,
		ApiCredentialOwner Owner,
		PrincipalRole Role
	);

	/// <inheritdoc/>
	public async Task SetApiCredentialRoleAsync(Guid? ownerUserId, Guid apiCredentialId, SetApiCredentialRoleCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		// 在同一事务中校验并更新凭据角色，避免所属用户在校验后被降级
		await using var transaction = await dbContext.Database.BeginTransactionAsync(cancellationToken);
		var target = await GetApiCredentialTargetAsync(ownerUserId, apiCredentialId, cancellationToken);
		EnsureApiCredentialRoleWithinOwnerRole(command.Role, target.Owner.Role);

		var updatedCount = await dbContext.ApiCredentials
			.WhereOwnerUserIdIfSpecified(ownerUserId)
			.WhereApiCredentialId(apiCredentialId)
			.ExecuteUpdateAsync(
				credential => credential.SetProperty(entity => entity.Role, command.Role),
				cancellationToken);

		EnsureEntityFound(updatedCount, "未找到指定的 API 凭据");
		await transaction.CommitAsync(cancellationToken);
	}

	/// <inheritdoc/>
	public async Task SetApiCredentialAuthorizedDevicesAsync(Guid? ownerUserId, Guid apiCredentialId, SetApiCredentialAuthorizedDevicesCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		// 在同一事务中校验凭据角色和设备范围并保存授权变更
		// 这样可以避免所属用户在校验与保存之间被降级或撤销设备授权
		await using var transaction = await dbContext.Database.BeginTransactionAsync(cancellationToken);
		var target = await GetApiCredentialTargetAsync(ownerUserId, apiCredentialId, cancellationToken);
		EnsureApiCredentialRoleWithinOwnerRole(target.Role, target.Owner.Role);

		await UpdateApiCredentialDeviceLinksAsync(target.ApiCredentialId, target.Owner, command.AuthorizedDeviceIds, false, cancellationToken);
		await dbContext.SaveChangesAsync(cancellationToken);
		await transaction.CommitAsync(cancellationToken);
	}

	/// <summary>
	/// 查询 API 凭据及其所属用户的角色
	/// </summary>
	/// <remarks>
	/// 调用方须在同一事务内查询目标、校验实际所属用户的权限并保存变更。
	/// 未指定所属用户 ID 时仍按凭据实际所属用户的角色和设备范围校验。
	/// </remarks>
	/// <param name="ownerUserId">限定的所属用户 ID，为 null 时仅按凭据 ID 定位</param>
	/// <param name="apiCredentialId">API 凭据 ID</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>API 凭据管理目标摘要</returns>
	private async Task<ApiCredentialTarget> GetApiCredentialTargetAsync(Guid? ownerUserId, Guid apiCredentialId, CancellationToken cancellationToken) {
		var target = await dbContext.ApiCredentials
			.AsNoTracking()
			.WhereOwnerUserIdIfSpecified(ownerUserId)
			.WhereApiCredentialId(apiCredentialId)
			.Select(credential => new {
				credential.ApiCredentialId,
				credential.UserId,
				credential.Role,
				RoleName = credential.User.UserRoles.Select(userRole => userRole.Role.Name).SingleOrDefault()
			})
			.SingleOrDefaultAsync(cancellationToken)
			?? throw new AccessAdministrationException(StatusCodes.Status404NotFound, "未找到指定的 API 凭据");

		return PrincipalRole.TryParse(target.RoleName, out var ownerRole)
			? new(target.ApiCredentialId, new(target.UserId, ownerRole), target.Role)
			: throw new AccessAdministrationException(StatusCodes.Status409Conflict, "API 凭据所属用户未正确设置角色");
	}

	/// <summary>
	/// 查询 API 凭据所属用户与角色
	/// </summary>
	/// <remarks>
	/// 创建凭据时，调用方须在同一事务内读取所属用户角色、校验授权范围并保存凭据。
	/// </remarks>
	/// <param name="users">已经限定所属用户范围的用户查询</param>
	/// <param name="notFoundMessage">未找到所属用户时使用的错误消息</param>
	/// <param name="invalidRoleMessage">所属用户角色无效时使用的错误消息</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>API 凭据所属用户摘要</returns>
	private static async Task<ApiCredentialOwner> GetApiCredentialOwnerAsync(
		IQueryable<User> users,
		string notFoundMessage,
		string invalidRoleMessage,
		CancellationToken cancellationToken) {
		var owner = await users
			.AsNoTracking()
			.Select(user => new {
				user.Id,
				RoleName = user.UserRoles.Select(userRole => userRole.Role.Name).SingleOrDefault()
			})
			.SingleOrDefaultAsync(cancellationToken)
			?? throw new AccessAdministrationException(StatusCodes.Status404NotFound, notFoundMessage);

		return PrincipalRole.TryParse(owner.RoleName, out var ownerRole)
			? new(owner.Id, ownerRole)
			: throw new AccessAdministrationException(StatusCodes.Status409Conflict, invalidRoleMessage);
	}

	/// <summary>
	/// 确保 API 凭据角色不高于所属用户角色
	/// </summary>
	/// <param name="role">API 凭据角色</param>
	/// <param name="ownerRole">所属用户角色</param>
	private static void EnsureApiCredentialRoleWithinOwnerRole(PrincipalRole role, PrincipalRole ownerRole) {
		EnsureDefinedRole(role, "无效的 API 凭据角色");

		if (role > ownerRole) {
			throw new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, "API 凭据角色不得高于所属用户角色");
		}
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