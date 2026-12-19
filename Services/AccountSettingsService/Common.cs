using System.Security.Claims;
using Microsoft.AspNetCore.Identity;

namespace DeviceStatusBeacon.Services;

/// <summary>
/// 账号设置服务。
/// </summary>
public sealed partial class AccountSettingsService(
	DeviceStatusBeaconContext dbContext,
	UserManager<User> userManager,
	IAccessAdministrationService accessAdministrationService) {
	/// <summary>
	/// 当前用户摘要
	/// </summary>
	/// <param name="UserId">用户 ID</param>
	/// <param name="Role">用户角色</param>
	private sealed record CurrentUserTarget(
		Guid UserId,
		PrincipalRole Role
	);

	/// <summary>
	/// 获取当前登录用户的 ID
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <returns>当前用户 ID</returns>
	private static Guid GetCurrentUserId(ClaimsPrincipal principal) =>
		principal.GetAuthenticatedPrincipalInfo() switch {
			(PrincipalKind.User, Guid userId, _) => userId,
			_ => throw new AccountSettingsException(StatusCodes.Status401Unauthorized, "当前用户未登录")
		};

	/// <summary>
	/// 查询管理 API 凭据所需的当前用户摘要
	/// </summary>
	/// <remarks>
	/// 从数据库读取当前角色，避免使用 Cookie 中可能没有刷新的角色声明。
	/// 当 <paramref name="ownedApiCredentialId"/> 不为 null 时，还会确认该 API 凭据归属于当前用户。
	/// </remarks>
	/// <param name="principal">当前登录主体</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <param name="ownedApiCredentialId">需要同时确认归属的 API 凭据 ID；为 null 时仅查询当前用户摘要</param>
	/// <returns>当前用户摘要</returns>
	private async Task<CurrentUserTarget> GetCurrentUserTargetAsync(ClaimsPrincipal principal, CancellationToken cancellationToken, Guid? ownedApiCredentialId = null) {
		var userId = GetCurrentUserId(principal);

		// 查询当前用户角色，并在操作已有 API 凭据时一并校验归属
		var target = await dbContext.Users
			.AsNoTracking()
			.WhereUserId(userId)
			.Select(user => new {
				user.Id,
				RoleName = user.UserRoles.Select(userRole => userRole.Role.Name).SingleOrDefault(),
				OwnsApiCredential = ownedApiCredentialId == null
					|| user.ApiCredentials.Any(credential => credential.ApiCredentialId == ownedApiCredentialId)
			})
			.SingleOrDefaultAsync(cancellationToken)
			?? throw new AccountSettingsException(StatusCodes.Status404NotFound, "未找到当前用户");

		if (!target.OwnsApiCredential) {
			// 当前用户只能操作自己归属的 API 凭据
			throw new AccountSettingsException(StatusCodes.Status404NotFound, "未找到指定的 API 凭据");
		}

		return PrincipalRole.TryParse(target.RoleName, out var role)
			? new(target.Id, role)
			: throw new AccountSettingsException(StatusCodes.Status409Conflict, "当前用户未正确设置角色");
	}
}