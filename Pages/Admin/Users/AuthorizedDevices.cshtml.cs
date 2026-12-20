using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace DeviceStatusBeacon.Pages.Admin.Users;

/// <summary>
/// 用户设备授权页模型
/// </summary>
[Authorize(Policy = AuthorizationPolicyNames.InteractiveAdminOnly)]
[RateLimit(RateLimitCategory.Read)]
public class AuthorizedDevicesModel(IAccessAdministrationQueryService accessAdministrationQueryService) : PageModel {
	/// <summary>
	/// 用户及其完整的设备授权范围
	/// </summary>
	public UserAuthorizedDevicesData PageData { get; private set; } = null!;

	/// <summary>
	/// 加载用户设备授权页
	/// </summary>
	/// <param name="userName">路由中的用户名</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>页面加载结果</returns>
	public async Task<IActionResult> OnGetAsync([FromRoute] string userName, CancellationToken cancellationToken) {
		var data = await accessAdministrationQueryService.GetUserAuthorizedDevicesAsync(userName, cancellationToken);
		if (data is null) {
			return NotFound();
		}

		// 将用户名大小写不匹配的请求重定向到规范地址
		if (userName != data.User.UserName) {
			return RedirectToPage(new { userName = data.User.UserName });
		}

		PageData = data;
		return Page();
	}
}