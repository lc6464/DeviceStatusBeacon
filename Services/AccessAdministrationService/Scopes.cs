using Microsoft.EntityFrameworkCore.ChangeTracking;

namespace DeviceStatusBeacon.Services;

public sealed partial class AccessAdministrationService {
	/// <summary>
	/// 按用户的新角色收窄 API 凭据权限范围
	/// </summary>
	/// <remarks>
	/// 调用方须在更新用户角色的事务内调用本方法，待凭据裁剪完成后再提交事务。
	/// 新角色为 <see cref="PrincipalRole.LimitedQuery"/> 时，按数据库中已保存的用户设备授权裁剪凭据。
	/// </remarks>
	/// <param name="userId">用户 ID</param>
	/// <param name="userNewRole">用户的新角色</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	private async Task ShrinkApiCredentialScopesAsync(Guid userId, PrincipalRole userNewRole, CancellationToken cancellationToken) {
		var authorizedDeviceIdsByUser = userNewRole == PrincipalRole.LimitedQuery
			? await GetAuthorizedDeviceIdsByUserAsync([userId], cancellationToken)
			: [];

		await ShrinkApiCredentialScopesAsync(
			[userId],
			userNewRole,
			authorizedDeviceIdsByUser,
			cancellationToken);
	}

	/// <summary>
	/// 按用户角色和目标设备范围收窄 API 凭据权限
	/// </summary>
	/// <remarks>
	/// 调用方须在同一事务内校验原始授权、更新用户设备关系并调用本方法。
	/// 用户设备关系尚未保存时，须传入变更后的完整授权集合，裁剪时一并保存两类关系。
	/// </remarks>
	/// <param name="userId">用户 ID</param>
	/// <param name="userNewRole">用户的新角色</param>
	/// <param name="userAuthorizedDeviceIds">用户新的授权设备 ID 列表；仅在用户为 <see cref="PrincipalRole.LimitedQuery"/> 时使用</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	private async Task ShrinkApiCredentialScopesAsync(Guid userId, PrincipalRole userNewRole, HashSet<Guid>? userAuthorizedDeviceIds, CancellationToken cancellationToken) {
		Dictionary<Guid, HashSet<Guid>> authorizedDeviceIdsByUser = [];

		if (userNewRole == PrincipalRole.LimitedQuery) {
			if (userAuthorizedDeviceIds is null) {
				throw new InvalidOperationException("用户新角色为 LimitedQuery 时必须提供新的授权设备 ID 列表");
			}

			authorizedDeviceIdsByUser[userId] = userAuthorizedDeviceIds;
		}

		await ShrinkApiCredentialScopesAsync(
			[userId],
			userNewRole,
			authorizedDeviceIdsByUser,
			cancellationToken);
	}

	/// <summary>
	/// 同步已跟踪的 API 凭据角色
	/// </summary>
	/// <param name="entry">当前上下文中的凭据条目，未跟踪时为 null</param>
	/// <param name="role">数据库更新后的凭据角色</param>
	private static void SynchronizeApiCredentialRole(EntityEntry<ApiCredential>? entry, PrincipalRole role) {
		if (entry is null) {
			return;
		}

		// 同步角色属性的当前值和原始值，并清除该属性的修改标记
		// 仅处理角色属性可以避免后续保存时重复写入角色，同时保留其他属性的待保存修改
		var property = entry.Property(credential => credential.Role);
		property.CurrentValue = role;
		property.OriginalValue = role;
		property.IsModified = false;
	}

	/// <summary>
	/// 批量收窄指定用户的 API 凭据权限范围
	/// </summary>
	/// <remarks>
	/// 同一批用户共用一个角色上限，设备侧撤权只传入有限查询用户。
	/// 调用方须在同一事务内完成用户权限变更和凭据裁剪。
	/// 本方法按事务内读取的角色同步已跟踪的凭据，并保存待处理的关系变更，事务由调用方提交。
	/// </remarks>
	/// <param name="userIds">所属用户 ID 列表</param>
	/// <param name="userNewRole">所属用户的新角色</param>
	/// <param name="authorizedDeviceIdsByLimitedQueryUser">有限查询用户 ID 到新授权设备 ID 集合的映射</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	private async Task ShrinkApiCredentialScopesAsync(
		List<Guid> userIds,
		PrincipalRole userNewRole,
		Dictionary<Guid, HashSet<Guid>> authorizedDeviceIdsByLimitedQueryUser,
		CancellationToken cancellationToken) {
		// 从数据库读取所有相关凭据的 ID、所属用户 ID 和角色，包括已禁用的凭据
		// 直接投影这些字段可以避免已跟踪实体中的旧角色影响判断
		// 禁用的凭据也要收缩权限，防止重新启用后越权
		var query = dbContext.ApiCredentials.Where(credential => userIds.Contains(credential.UserId));
		var credentials = await query
			.AsNoTracking()
			.Select(credential => new { credential.ApiCredentialId, credential.UserId, credential.Role })
			.ToListAsync(cancellationToken);

		// 以所属用户的新角色为上限，批量降低超出上限的凭据角色
		// 先检查是否有凭据需要降级，避免仅撤销设备授权时执行无效更新
		if (credentials.Any(credential => credential.Role > userNewRole)) {
			await query
				.Where(credential => credential.Role > userNewRole)
				.ExecuteUpdateAsync(
					setters => setters.SetProperty(credential => credential.Role, userNewRole),
					cancellationToken);
		}

		// 将裁剪后的角色同步到已跟踪的凭据
		// 取数据库中原有角色与用户新角色中的较低者，避免提升原本权限较低的凭据
		// 只获取一次本地视图，避免逐个凭据触发变更检测
		var local = dbContext.ApiCredentials.Local;
		if (local.Count > 0) {
			foreach (var credential in credentials) {
				var role = credential.Role > userNewRole ? userNewRole : credential.Role;
				SynchronizeApiCredentialRole(local.FindEntry(credential.ApiCredentialId), role);
			}
		}

		// 按所属用户的授权设备列表收窄有限查询用户的凭据设备范围
		// 其他用户的预设授权暂不限制凭据的设备范围
		if (userNewRole == PrincipalRole.LimitedQuery && credentials.Count > 0) {
			// 在内存中取出所有属于有限查询用户的凭据及其所属用户 ID
			var limitedQueryCredentialOwners = credentials.ToDictionary(credential => credential.ApiCredentialId, credential => credential.UserId);

			// 取出所有需要被裁剪的 ApiCredentialId
			var limitedQueryCredentialIds = limitedQueryCredentialOwners.Keys.ToHashSet();

			// 通过需要被裁剪的凭据 ID 查询其授权列表
			var credentialAuthorizations = await dbContext.ApiCredentialDevices
				.Where(authorization => limitedQueryCredentialIds.Contains(authorization.AuthorizedApiCredentialsApiCredentialId))
				.ToListAsync(cancellationToken);

			foreach (var authorization in credentialAuthorizations) {
				// 根据凭据 ID 找到所属的 LimitedQuery 用户 ID
				var ownerUserId = limitedQueryCredentialOwners[authorization.AuthorizedApiCredentialsApiCredentialId];

				// 根据所属用户 ID 找到新的授权设备 ID 列表
				if (!authorizedDeviceIdsByLimitedQueryUser.TryGetValue(ownerUserId, out var authorizedDeviceIds)) {
					throw new InvalidOperationException("LimitedQuery 用户必须提供新的授权设备 ID 列表");
				}

				// 如果凭据授权的设备不在用户新的授权设备列表中，则删除该授权
				if (!authorizedDeviceIds.Contains(authorization.AuthorizedDevicesDeviceId)) {
					// 将对应的 ApiCredentialDevice 标记为待删除，循环结束后统一保存
					dbContext.ApiCredentialDevices.Remove(authorization);
				}
			}
		}

		// 统一保存用户和凭据的设备授权变更
		// 即使用户没有凭据，用户侧撤权也可能留下待保存的设备关系变更
		await dbContext.SaveChangesAsync(cancellationToken);
	}

	/// <summary>
	/// 按用户批量读取已保存的授权设备 ID 集合
	/// </summary>
	/// <remarks>
	/// 用于裁剪凭据时，调用方须在裁剪事务内读取授权范围。
	/// 若本次撤权已修改 DeviceUser，须先保存关系变更再查询。
	/// </remarks>
	/// <param name="userIds">用户 ID 列表</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>用户 ID 到授权设备 ID 集合的映射；没有授权设备的用户对应空集合</returns>
	private async Task<Dictionary<Guid, HashSet<Guid>>> GetAuthorizedDeviceIdsByUserAsync(List<Guid> userIds, CancellationToken cancellationToken) {
		if (userIds.Count == 0) {
			return [];
		}

		var result = userIds.ToDictionary(userId => userId, _ => new HashSet<Guid>());

		// 直接读取显式 DeviceUser 中间表，避免经由 Device/User 导航生成更复杂的查询
		var authorizationRows = await dbContext.DeviceUsers
			.AsNoTracking()
			.Where(authorization => userIds.Contains(authorization.AuthorizedUsersId))
			.Select(authorization => new {
				UserId = authorization.AuthorizedUsersId,
				DeviceId = authorization.AuthorizedDevicesDeviceId
			})
			.ToListAsync(cancellationToken);

		foreach (var authorizationRow in authorizationRows) {
			// 按用户 ID 将已查询的设备 ID 归入对应集合
			result[authorizationRow.UserId].Add(authorizationRow.DeviceId);
		}

		return result;
	}
}