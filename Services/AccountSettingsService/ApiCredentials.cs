using System.Security.Claims;

namespace DeviceStatusBeacon.Services;

public sealed partial class AccountSettingsService {
	/// <summary>
	/// 为当前用户创建 API 凭据
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="command">API 凭据创建请求</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务，任务结果为 API 凭据创建结果</returns>
	public async Task<CreateApiCredentialCommandResult> CreateApiCredentialAsync(ClaimsPrincipal principal, CreateApiCredentialCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);

		var target = await GetCurrentUserTargetAsync(principal, cancellationToken);
		try {
			// 当前用户入口只负责归属限定，个人凭据创建复用管理员服务
			return await accessAdministrationService.CreateApiCredentialAsync(target.UserId, command, cancellationToken);
		} catch (AccessAdministrationException e) {
			throw ToAccountSettingsException(e);
		}
	}

	/// <summary>
	/// 更新当前用户指定 API 凭据的显示名称
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="apiCredentialId">API 凭据 ID</param>
	/// <param name="command">API 凭据显示名称更新请求</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	public async Task SetApiCredentialDisplayNameAsync(ClaimsPrincipal principal, Guid apiCredentialId, SetApiCredentialDisplayNameCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);

		await GetCurrentUserTargetAsync(principal, cancellationToken, apiCredentialId);
		try {
			// 当前用户入口只负责归属校验，显示名称更新复用管理员服务
			await accessAdministrationService.SetApiCredentialDisplayNameAsync(apiCredentialId, command, cancellationToken);
		} catch (AccessAdministrationException e) {
			throw ToAccountSettingsException(e);
		}
	}

	/// <summary>
	/// 更新当前用户指定 API 凭据的启用状态
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="apiCredentialId">API 凭据 ID</param>
	/// <param name="command">API 凭据启用状态更新请求</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	public async Task SetApiCredentialEnabledAsync(ClaimsPrincipal principal, Guid apiCredentialId, SetApiCredentialEnabledCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);

		await GetCurrentUserTargetAsync(principal, cancellationToken, apiCredentialId);
		try {
			// 当前用户入口只负责归属校验，启用状态更新复用管理员服务
			await accessAdministrationService.SetApiCredentialEnabledAsync(apiCredentialId, command, cancellationToken);
		} catch (AccessAdministrationException e) {
			throw ToAccountSettingsException(e);
		}
	}

	/// <summary>
	/// 更新当前用户指定 API 凭据的角色和设备授权范围
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="apiCredentialId">API 凭据 ID</param>
	/// <param name="command">API 凭据角色更新请求</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	public async Task SetApiCredentialRoleAsync(ClaimsPrincipal principal, Guid apiCredentialId, SetApiCredentialRoleCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);

		await GetCurrentUserTargetAsync(principal, cancellationToken, apiCredentialId);
		try {
			// 当前用户入口只负责归属校验，凭据角色更新复用管理员服务
			await accessAdministrationService.SetApiCredentialRoleAsync(apiCredentialId, command, cancellationToken);
		} catch (AccessAdministrationException e) {
			throw ToAccountSettingsException(e);
		}
	}

	/// <summary>
	/// 更新当前用户指定 API 凭据的授权设备范围
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="apiCredentialId">API 凭据 ID</param>
	/// <param name="command">API 凭据授权设备更新请求</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	public async Task SetApiCredentialAuthorizedDevicesAsync(ClaimsPrincipal principal, Guid apiCredentialId, SetApiCredentialAuthorizedDevicesCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);

		await GetCurrentUserTargetAsync(principal, cancellationToken, apiCredentialId);
		try {
			// 当前用户入口只负责归属校验，授权设备更新复用管理员服务
			await accessAdministrationService.SetApiCredentialAuthorizedDevicesAsync(apiCredentialId, command, cancellationToken);
		} catch (AccessAdministrationException e) {
			throw ToAccountSettingsException(e);
		}
	}

	/// <summary>
	/// 重置当前用户指定 API 凭据的操作密钥
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="apiCredentialId">API 凭据 ID</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务，任务结果为 API 凭据密钥重置结果</returns>
	public async Task<ResetApiCredentialSecretKeyCommandResult> ResetApiCredentialSecretKeyAsync(ClaimsPrincipal principal, Guid apiCredentialId, CancellationToken cancellationToken = default) {
		await GetCurrentUserTargetAsync(principal, cancellationToken, apiCredentialId);
		try {
			// 当前用户入口只负责归属校验，凭据密钥重置复用管理员服务
			return await accessAdministrationService.ResetApiCredentialSecretKeyAsync(apiCredentialId, cancellationToken);
		} catch (AccessAdministrationException e) {
			throw ToAccountSettingsException(e);
		}
	}

	/// <summary>
	/// 删除当前用户指定 API 凭据
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="apiCredentialId">API 凭据 ID</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	public async Task DeleteApiCredentialAsync(ClaimsPrincipal principal, Guid apiCredentialId, CancellationToken cancellationToken = default) {
		await GetCurrentUserTargetAsync(principal, cancellationToken, apiCredentialId);
		try {
			// 当前用户入口只负责归属校验，删除凭据操作复用管理员服务
			await accessAdministrationService.DeleteApiCredentialAsync(apiCredentialId, cancellationToken);
		} catch (AccessAdministrationException e) {
			throw ToAccountSettingsException(e);
		}
	}

	/// <summary>
	/// 将访问管理服务异常转换为账号设置服务异常
	/// </summary>
	/// <param name="exception">访问管理服务异常</param>
	/// <returns>账号设置服务异常</returns>
	private static AccountSettingsException ToAccountSettingsException(AccessAdministrationException exception) =>
		new(exception.StatusCode, exception.Message);
}