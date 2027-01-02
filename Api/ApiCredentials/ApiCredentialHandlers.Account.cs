using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;

namespace DeviceStatusBeacon.Api.ApiCredentials;

/// <summary>
/// API 凭据管理请求处理方法
/// </summary>
internal static partial class ApiCredentialHandlers {
	/// <summary>
	/// 为当前用户创建 API 凭据
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="request">API 凭据创建请求</param>
	/// <param name="accountSettingsService">账号设置服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>凭据 ID 和一次性显示的密钥</returns>
	public static async Task<IResult> CreateAccountApiCredentialAsync(
		ClaimsPrincipal principal,
		CreateApiCredentialCommand request,
		AccountSettingsService accountSettingsService,
		CancellationToken cancellationToken) {
		var commandResult = await accountSettingsService.CreateApiCredentialAsync(principal, request, cancellationToken);

		// 使用单条凭据的删除路由生成资源地址，当前未提供凭据详情查询端点
		return Results.CreatedAtRoute("DeleteAccountApiCredential", new {
			apiCredentialId = commandResult.ApiCredentialId
		}, commandResult);
	}

	/// <summary>
	/// 更新当前用户的 API 凭据显示名称
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="apiCredentialId">路由中的 API 凭据 ID</param>
	/// <param name="request">API 凭据显示名称更新请求</param>
	/// <param name="accountSettingsService">账号设置服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>操作成功的无内容响应</returns>
	public static async Task<IResult> SetAccountApiCredentialDisplayNameAsync(
		ClaimsPrincipal principal,
		[FromRoute] Guid apiCredentialId,
		SetApiCredentialDisplayNameCommand request,
		AccountSettingsService accountSettingsService,
		CancellationToken cancellationToken) {
		await accountSettingsService.SetApiCredentialDisplayNameAsync(principal, apiCredentialId, request, cancellationToken);
		return Results.NoContent();
	}

	/// <summary>
	/// 更新当前用户的 API 凭据角色
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="apiCredentialId">路由中的 API 凭据 ID</param>
	/// <param name="request">API 凭据角色更新请求</param>
	/// <param name="accountSettingsService">账号设置服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>操作成功的无内容响应</returns>
	public static async Task<IResult> SetAccountApiCredentialRoleAsync(
		ClaimsPrincipal principal,
		[FromRoute] Guid apiCredentialId,
		SetApiCredentialRoleCommand request,
		AccountSettingsService accountSettingsService,
		CancellationToken cancellationToken) {
		await accountSettingsService.SetApiCredentialRoleAsync(principal, apiCredentialId, request, cancellationToken);
		return Results.NoContent();
	}

	/// <summary>
	/// 更新当前用户的 API 凭据启用状态
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="apiCredentialId">路由中的 API 凭据 ID</param>
	/// <param name="request">API 凭据启用状态更新请求</param>
	/// <param name="accountSettingsService">账号设置服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>操作成功的无内容响应</returns>
	public static async Task<IResult> SetAccountApiCredentialEnabledAsync(
		ClaimsPrincipal principal,
		[FromRoute] Guid apiCredentialId,
		SetApiCredentialEnabledCommand request,
		AccountSettingsService accountSettingsService,
		CancellationToken cancellationToken) {
		await accountSettingsService.SetApiCredentialEnabledAsync(principal, apiCredentialId, request, cancellationToken);
		return Results.NoContent();
	}

	/// <summary>
	/// 重置当前用户的 API 凭据密钥
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="apiCredentialId">路由中的 API 凭据 ID</param>
	/// <param name="accountSettingsService">账号设置服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一次性显示的新密钥</returns>
	public static Task<ResetApiCredentialSecretKeyCommandResult> ResetAccountApiCredentialSecretKeyAsync(
		ClaimsPrincipal principal,
		[FromRoute] Guid apiCredentialId,
		AccountSettingsService accountSettingsService,
		CancellationToken cancellationToken) =>
		accountSettingsService.ResetApiCredentialSecretKeyAsync(principal, apiCredentialId, cancellationToken);

	/// <summary>
	/// 删除当前用户的 API 凭据
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="apiCredentialId">路由中的 API 凭据 ID</param>
	/// <param name="accountSettingsService">账号设置服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>操作成功的无内容响应</returns>
	public static async Task<IResult> DeleteAccountApiCredentialAsync(
		ClaimsPrincipal principal,
		[FromRoute] Guid apiCredentialId,
		AccountSettingsService accountSettingsService,
		CancellationToken cancellationToken) {
		await accountSettingsService.DeleteApiCredentialAsync(principal, apiCredentialId, cancellationToken);
		return Results.NoContent();
	}
}