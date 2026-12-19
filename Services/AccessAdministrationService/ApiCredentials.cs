using Microsoft.Data.Sqlite;

namespace DeviceStatusBeacon.Services;

public sealed partial class AccessAdministrationService {
	/// <inheritdoc/>
	public Task<CreateApiCredentialCommandResult> CreateApiCredentialAsync(Guid ownerUserId, CreateApiCredentialCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		return CreateApiCredentialAsync(dbContext.Users.WhereUserId(ownerUserId), command, cancellationToken);
	}

	/// <inheritdoc/>
	public Task<CreateApiCredentialCommandResult> CreateApiCredentialAsync(string ownerUserName, CreateApiCredentialCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		// 用户名入口先归一化再查找，保持与 Identity 用户名唯一索引一致的匹配语义
		var ownerNameLookup = CreateUserNameLookup(ownerUserName);
		return CreateApiCredentialAsync(dbContext.Users.WhereUserName(ownerNameLookup), command, cancellationToken);
	}

	/// <inheritdoc/>
	public async Task SetApiCredentialDisplayNameAsync(Guid apiCredentialId, SetApiCredentialDisplayNameCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		try {
			// 直接更新凭据显示名称，同一用户下的名称唯一性由数据库索引保证
			var updatedCount = await dbContext.ApiCredentials
				.WhereApiCredentialId(apiCredentialId)
				.ExecuteUpdateAsync(
					credential => credential.SetProperty(entity => entity.DisplayName, command.DisplayName),
					cancellationToken);

			EnsureEntityFound(updatedCount, "未找到指定的 API 凭据");
		} catch (DbUpdateException e) when (e.InnerException is SqliteException { SqliteExtendedErrorCode: 2067 }) {
			throw new AccessAdministrationException(StatusCodes.Status409Conflict, "指定的 API 凭据显示名称在关联用户下已被使用");
		}
	}

	/// <inheritdoc/>
	public async Task SetApiCredentialEnabledAsync(Guid apiCredentialId, SetApiCredentialEnabledCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		// 直接更新凭据的启用状态，无需加载凭据实体
		var updatedCount = await dbContext.ApiCredentials
			.WhereApiCredentialId(apiCredentialId)
			.ExecuteUpdateAsync(
				credential => credential.SetProperty(entity => entity.Enabled, command.Enabled),
				cancellationToken);

		EnsureEntityFound(updatedCount, "未找到指定的 API 凭据");
	}

	/// <inheritdoc/>
	public async Task SetApiCredentialRoleAsync(Guid apiCredentialId, SetApiCredentialRoleCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		// 在同一事务中校验并更新凭据角色，避免所属用户在校验后被降级
		await using var transaction = await dbContext.Database.BeginTransactionAsync(cancellationToken);
		var target = await GetApiCredentialTargetAsync(apiCredentialId, cancellationToken);
		EnsureApiCredentialRoleWithinOwnerRole(command.Role, target.Owner.Role);

		var updatedCount = await dbContext.ApiCredentials
			.WhereApiCredentialId(apiCredentialId)
			.ExecuteUpdateAsync(
				credential => credential.SetProperty(entity => entity.Role, command.Role),
				cancellationToken);

		EnsureEntityFound(updatedCount, "未找到指定的 API 凭据");
		await transaction.CommitAsync(cancellationToken);

		// 事务提交后，将新角色同步到当前上下文中已跟踪的凭据
		// ExecuteUpdateAsync 只更新数据库，不会同步已跟踪的实体
		SynchronizeApiCredentialRole(dbContext.ApiCredentials.Local.FindEntry(apiCredentialId), command.Role);
	}

	/// <inheritdoc/>
	public async Task SetApiCredentialAuthorizedDevicesAsync(Guid apiCredentialId, SetApiCredentialAuthorizedDevicesCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		// 在同一事务中校验凭据角色和设备范围并保存授权变更
		// 这样可以避免所属用户在校验与保存之间被降级或撤销设备授权
		await using var transaction = await dbContext.Database.BeginTransactionAsync(cancellationToken);
		var target = await GetApiCredentialTargetAsync(apiCredentialId, cancellationToken);
		EnsureApiCredentialRoleWithinOwnerRole(target.Role, target.Owner.Role);

		await UpdateApiCredentialDeviceLinksAsync(target.ApiCredentialId, target.Owner, command.AuthorizedDeviceIds, false, cancellationToken);
		await dbContext.SaveChangesAsync(cancellationToken);
		await transaction.CommitAsync(cancellationToken);
	}

	/// <inheritdoc/>
	public async Task<ResetApiCredentialSecretKeyCommandResult> ResetApiCredentialSecretKeyAsync(Guid apiCredentialId, CancellationToken cancellationToken = default) {
		// 生成新密钥并保存受保护的密钥，明文仅在本次重置成功时返回
		var unprotectedSecretKey = SecurityServiceV1.GenerateRandomBytes();
		var protectedSecretKey = dataProtector.ProtectKey(unprotectedSecretKey);

		var updatedCount = await dbContext.ApiCredentials
			.WhereApiCredentialId(apiCredentialId)
			.ExecuteUpdateAsync(
				credential => credential.SetProperty(entity => entity.ProtectedSecretKey, protectedSecretKey),
				cancellationToken);

		EnsureEntityFound(updatedCount, "未找到指定的 API 凭据");

		return new(Convert.ToBase64String(unprotectedSecretKey));
	}

	/// <inheritdoc/>
	public async Task DeleteApiCredentialAsync(Guid apiCredentialId, CancellationToken cancellationToken = default) {
		var deletedCount = await dbContext.ApiCredentials
			.WhereApiCredentialId(apiCredentialId)
			.ExecuteDeleteAsync(cancellationToken);

		EnsureEntityFound(deletedCount, "未找到指定的 API 凭据");
	}

	/// <summary>
	/// 创建 API 凭据
	/// </summary>
	/// <param name="users">已经限定所属用户范围的用户查询</param>
	/// <param name="command">API 凭据创建请求</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务，任务结果为 API 凭据创建结果</returns>
	private async Task<CreateApiCredentialCommandResult> CreateApiCredentialAsync(IQueryable<User> users, CreateApiCredentialCommand command, CancellationToken cancellationToken) {
		// 在创建凭据的事务中读取所属用户的角色，校验新凭据的角色上限
		// 后续设备授权校验和凭据写入共用该事务，避免校验后所属用户的权限发生变化
		await using var transaction = await dbContext.Database.BeginTransactionAsync(cancellationToken);
		var owner = await GetApiCredentialOwnerAsync(
			users,
			"未找到指定的所属用户",
			"所属用户未正确设置角色",
			cancellationToken);
		EnsureApiCredentialRoleWithinOwnerRole(command.Role, owner.Role);

		// 生成凭据密钥并将保护后的密钥写入新凭据
		// 密钥明文只在创建成功时返回一次，后续只能重置
		var unprotectedSecretKey = SecurityServiceV1.GenerateRandomBytes();
		var newCredential = new ApiCredential {
			UserId = owner.UserId,
			DisplayName = command.DisplayName,
			ProtectedSecretKey = dataProtector.ProtectKey(unprotectedSecretKey),
			Role = command.Role
		};

		try {
			dbContext.ApiCredentials.Add(newCredential);
			await UpdateApiCredentialDeviceLinksAsync(newCredential.ApiCredentialId, owner, command.AuthorizedDeviceIds, true, cancellationToken);
			await dbContext.SaveChangesAsync(cancellationToken);
		} catch (DbUpdateException e) when (e.InnerException is SqliteException { SqliteExtendedErrorCode: 2067 }) {
			throw new AccessAdministrationException(StatusCodes.Status409Conflict, "指定的 API 凭据显示名称在关联用户下已被使用");
		}

		await transaction.CommitAsync(cancellationToken);
		return new(
			newCredential.ApiCredentialId,
			Convert.ToBase64String(unprotectedSecretKey));
	}
}