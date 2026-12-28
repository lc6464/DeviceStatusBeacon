using Microsoft.Data.Sqlite;

namespace DeviceStatusBeacon.Services;

public sealed partial class AccessAdministrationService {
	/// <inheritdoc/>
	public async Task<CreateUserCommandResult> CreateUserAsync(CreateUserCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		EnsureValidUserName(command.UserName, "用户名不符合身份标识格式");
		EnsureDefinedRole(command.Role, "无效的用户角色");

		var newUser = new User {
			UserName = command.UserName,
			DisplayName = command.DisplayName
		};

		// 在同一事务中创建用户、分配角色并保存设备授权，避免仅保存部分配置
		await using var transaction = await dbContext.Database.BeginTransactionAsync(cancellationToken);

		EnsureIdentitySucceeded(await userManager.CreateAsync(newUser, command.Password));
		EnsureIdentitySucceeded(await userManager.AddToRoleAsync(newUser, command.Role.ToString()));
		var authorizedDeviceIds = command.AuthorizedDeviceIds?.ToHashSet() ?? [];
		await UpdateAuthorizedDeviceLinksAsync(newUser.Id, [], authorizedDeviceIds, cancellationToken);
		await dbContext.SaveChangesAsync(cancellationToken);

		await transaction.CommitAsync(cancellationToken);

		return new(
			newUser.Id,
			newUser.UserName,
			newUser.DisplayName,
			command.Role);
	}

	/// <inheritdoc/>
	public async Task RenameUserAsync(Guid userId, RenameUserCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		EnsureValidUserName(command.NewUserName, "新用户名不符合身份标识格式");

		var user = await FindUserByIdAsync(userId);
		await RenameUserAsync(user, command.NewUserName);
	}

	/// <inheritdoc/>
	public async Task RenameUserAsync(string userName, RenameUserCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		EnsureValidUserName(command.NewUserName, "新用户名不符合身份标识格式");

		var user = await FindUserByNameAsync(userName);
		await RenameUserAsync(user, command.NewUserName);
	}

	/// <inheritdoc/>
	public async Task SetUserDisplayNameAsync(Guid userId, SetUserDisplayNameCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		await SetUserDisplayNameAsync(
			dbContext.Users.WhereUserId(userId),
			command.DisplayName,
			cancellationToken);
	}

	/// <inheritdoc/>
	public async Task SetUserDisplayNameAsync(string userName, SetUserDisplayNameCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		var userNameLookup = CreateUserNameLookup(userName);
		await SetUserDisplayNameAsync(
			dbContext.Users.WhereUserName(userNameLookup),
			command.DisplayName,
			cancellationToken);
	}

	/// <inheritdoc/>
	public async Task ResetUserPasswordAsync(Guid userId, ResetUserPasswordCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		var user = await FindUserByIdAsync(userId);

		// 通过 Identity 重置令牌更新密码，沿用密码校验规则且无需提供旧密码
		var resetToken = await userManager.GeneratePasswordResetTokenAsync(user);
		EnsureIdentitySucceeded(await userManager.ResetPasswordAsync(user, resetToken, command.NewPassword));
	}

	/// <inheritdoc/>
	public async Task ResetUserPasswordAsync(string userName, ResetUserPasswordCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message));

		var user = await FindUserByNameAsync(userName);

		// 通过 Identity 重置令牌更新密码，沿用密码校验规则且无需提供旧密码
		var resetToken = await userManager.GeneratePasswordResetTokenAsync(user);
		EnsureIdentitySucceeded(await userManager.ResetPasswordAsync(user, resetToken, command.NewPassword));
	}

	/// <inheritdoc/>
	public async Task DeleteUserAsync(Guid userId, Guid? executingUserId = null, CancellationToken cancellationToken = default) {
		var user = await FindUserByIdAsync(userId);
		EnsureNotExecutingUser(user.Id, executingUserId, "不允许删除当前登录用户");
		EnsureIdentitySucceeded(await userManager.DeleteAsync(user));
	}

	/// <inheritdoc/>
	public async Task DeleteUserAsync(string userName, Guid? executingUserId = null, CancellationToken cancellationToken = default) {
		var user = await FindUserByNameAsync(userName);
		EnsureNotExecutingUser(user.Id, executingUserId, "不允许删除当前登录用户");
		EnsureIdentitySucceeded(await userManager.DeleteAsync(user));
	}

	/// <summary>
	/// 更新指定用户的用户名
	/// </summary>
	/// <param name="user">目标用户</param>
	/// <param name="newUserName">新用户名</param>
	/// <returns>一个表示异步操作的任务</returns>
	private async Task RenameUserAsync(User user, string newUserName) {
		try {
			EnsureIdentitySucceeded(await userManager.SetUserNameAsync(user, newUserName));
		} catch (DbUpdateException e) when (e.InnerException is SqliteException { SqliteExtendedErrorCode: 2067 }) {
			// 将保存时的唯一索引冲突映射为与 Identity 重名校验一致的错误
			// 其他用户可能在校验通过后、保存前占用该用户名
			throw new AccessAdministrationException(StatusCodes.Status409Conflict, userManager.ErrorDescriber.DuplicateUserName(newUserName).Description);
		}
	}

	/// <summary>
	/// 更新指定用户的显示名称
	/// </summary>
	/// <param name="users">已经限定目标用户范围的用户查询</param>
	/// <param name="displayName">新的显示名称</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	private static async Task SetUserDisplayNameAsync(IQueryable<User> users, string? displayName, CancellationToken cancellationToken) {
		// 在同一条更新语句中写入显示名称并更换 Identity 并发戳
		// 这样可阻止先前读取用户的 Identity 操作在保存时覆盖新的显示名称
		// 为节约一次数据库往返，设计上允许两个管理员同时修改用户显示名称，后者覆盖前者的修改
		var concurrencyStamp = Guid.NewGuid().ToString();
		var updatedCount = await users.ExecuteUpdateAsync(
			user => user
				.SetProperty(entity => entity.DisplayName, displayName)
				.SetProperty(entity => entity.ConcurrencyStamp, concurrencyStamp),
			cancellationToken);

		EnsureEntityFound(updatedCount, "未找到指定的用户");
	}

	/// <summary>
	/// 确保用户名符合身份标识格式
	/// </summary>
	/// <param name="userName">用户名</param>
	/// <param name="message">格式错误时使用的错误消息</param>
	private static void EnsureValidUserName(string userName, string message) {
		if (!IdentityNameRules.IsValid(userName)) {
			throw new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message);
		}
	}
}