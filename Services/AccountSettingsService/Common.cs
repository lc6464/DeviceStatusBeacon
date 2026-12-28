using System.Security.Claims;
using Microsoft.AspNetCore.Identity;

namespace DeviceStatusBeacon.Services;

/// <summary>
/// 账号设置服务
/// </summary>
public sealed partial class AccountSettingsService(
	DeviceStatusBeaconContext dbContext,
	UserManager<User> userManager,
	IAccessAdministrationService accessAdministrationService) {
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
}