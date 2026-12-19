using System.Security.Claims;
using Microsoft.AspNetCore.Identity;

namespace DeviceStatusBeacon.Services;

public sealed partial class AccountSettingsService {
	/// <summary>
	/// 更新当前用户的显示名称
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="command">显示名称更新请求</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	public async Task SetDisplayNameAsync(ClaimsPrincipal principal, SetCurrentUserDisplayNameCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccountSettingsException(StatusCodes.Status422UnprocessableEntity, message));

		// 加载当前用户并复用跟踪实体，供页面保存后刷新登录信息
		var user = await GetCurrentUserAsync(principal);

		// 更新显示名称和并发戳
		user.DisplayName = command.DisplayName;
		user.ConcurrencyStamp = Guid.NewGuid().ToString();
		try {
			await dbContext.SaveChangesAsync(cancellationToken);
		} catch (DbUpdateConcurrencyException) {
			throw new AccountSettingsException(StatusCodes.Status409Conflict, "当前用户信息已发生变化，请重新加载后再进行修改");
		}
	}

	/// <summary>
	/// 修改当前用户的密码
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="command">密码修改请求</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	public async Task ChangePasswordAsync(ClaimsPrincipal principal, ChangeCurrentUserPasswordCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new AccountSettingsException(StatusCodes.Status422UnprocessableEntity, message));

		var user = await GetCurrentUserAsync(principal);

		// 通过 Identity 校验当前密码并更新密码哈希
		cancellationToken.ThrowIfCancellationRequested();
		var result = await userManager.ChangePasswordAsync(user, command.CurrentPassword, command.NewPassword);

		if (!result.Succeeded) {
			// 区分用户信息并发修改和密码校验失败
			var statusCode = result.Errors.Any(error => error.Code == nameof(IdentityErrorDescriber.ConcurrencyFailure))
				? StatusCodes.Status409Conflict
				: StatusCodes.Status422UnprocessableEntity;
			throw new AccountSettingsException(
				statusCode,
				string.Join(Environment.NewLine, result.Errors.Select(error => error.Description)));
		}
	}

	/// <summary>
	/// 获取当前登录用户的跟踪实体
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <returns>当前用户实体</returns>
	private async Task<User> GetCurrentUserAsync(ClaimsPrincipal principal) =>
		await userManager.FindByIdAsync(GetCurrentUserId(principal).ToString())
			?? throw new AccountSettingsException(StatusCodes.Status404NotFound, "未找到当前用户");
}