using Microsoft.AspNetCore.Mvc;

namespace DeviceStatusBeacon.Api;

/// <summary>
/// 管理员代管用户 API 凭据的处理方法
/// </summary>
internal static partial class ApiCredentialHandlers {
	/// <summary>
	/// 为指定用户创建 API 凭据
	/// </summary>
	/// <param name="userId">路由中的所属用户 ID</param>
	/// <param name="request">API 凭据创建请求</param>
	/// <param name="accessAdministrationService">访问管理服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>凭据 ID 和一次性显示的密钥</returns>
	public static async Task<IResult> CreateUserApiCredentialAsync(
		[FromRoute] Guid userId,
		CreateApiCredentialCommand request,
		IAccessAdministrationService accessAdministrationService,
		CancellationToken cancellationToken) {
		var commandResult = await accessAdministrationService.CreateApiCredentialAsync(userId, request, cancellationToken);

		// 使用单条凭据的删除路由生成资源地址，当前未提供凭据详情查询端点
		return Results.CreatedAtRoute("DeleteUserApiCredential", new {
			userId,
			apiCredentialId = commandResult.ApiCredentialId
		}, commandResult);
	}

	/// <summary>
	/// 更新指定用户的 API 凭据显示名称
	/// </summary>
	/// <param name="userId">路由中的所属用户 ID</param>
	/// <param name="apiCredentialId">路由中的 API 凭据 ID</param>
	/// <param name="request">API 凭据显示名称更新请求</param>
	/// <param name="accessAdministrationService">访问管理服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>操作成功的无内容响应</returns>
	public static async Task<IResult> SetUserApiCredentialDisplayNameAsync(
		[FromRoute] Guid userId,
		[FromRoute] Guid apiCredentialId,
		SetApiCredentialDisplayNameCommand request,
		IAccessAdministrationService accessAdministrationService,
		CancellationToken cancellationToken) {
		await accessAdministrationService.SetApiCredentialDisplayNameAsync(userId, apiCredentialId, request, cancellationToken);
		return Results.NoContent();
	}

	/// <summary>
	/// 更新指定用户的 API 凭据角色
	/// </summary>
	/// <param name="userId">路由中的所属用户 ID</param>
	/// <param name="apiCredentialId">路由中的 API 凭据 ID</param>
	/// <param name="request">API 凭据角色更新请求</param>
	/// <param name="accessAdministrationService">访问管理服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>操作成功的无内容响应</returns>
	public static async Task<IResult> SetUserApiCredentialRoleAsync(
		[FromRoute] Guid userId,
		[FromRoute] Guid apiCredentialId,
		SetApiCredentialRoleCommand request,
		IAccessAdministrationService accessAdministrationService,
		CancellationToken cancellationToken) {
		await accessAdministrationService.SetApiCredentialRoleAsync(userId, apiCredentialId, request, cancellationToken);
		return Results.NoContent();
	}

	/// <summary>
	/// 更新指定用户的 API 凭据启用状态
	/// </summary>
	/// <param name="userId">路由中的所属用户 ID</param>
	/// <param name="apiCredentialId">路由中的 API 凭据 ID</param>
	/// <param name="request">API 凭据启用状态更新请求</param>
	/// <param name="accessAdministrationService">访问管理服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>操作成功的无内容响应</returns>
	public static async Task<IResult> SetUserApiCredentialEnabledAsync(
		[FromRoute] Guid userId,
		[FromRoute] Guid apiCredentialId,
		SetApiCredentialEnabledCommand request,
		IAccessAdministrationService accessAdministrationService,
		CancellationToken cancellationToken) {
		await accessAdministrationService.SetApiCredentialEnabledAsync(userId, apiCredentialId, request, cancellationToken);
		return Results.NoContent();
	}

	/// <summary>
	/// 重置指定用户的 API 凭据密钥
	/// </summary>
	/// <param name="userId">路由中的所属用户 ID</param>
	/// <param name="apiCredentialId">路由中的 API 凭据 ID</param>
	/// <param name="accessAdministrationService">访问管理服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一次性显示的新密钥</returns>
	public static Task<ResetApiCredentialSecretKeyCommandResult> ResetUserApiCredentialSecretKeyAsync(
		[FromRoute] Guid userId,
		[FromRoute] Guid apiCredentialId,
		IAccessAdministrationService accessAdministrationService,
		CancellationToken cancellationToken) =>
		accessAdministrationService.ResetApiCredentialSecretKeyAsync(userId, apiCredentialId, cancellationToken);

	/// <summary>
	/// 删除指定用户的 API 凭据
	/// </summary>
	/// <param name="userId">路由中的所属用户 ID</param>
	/// <param name="apiCredentialId">路由中的 API 凭据 ID</param>
	/// <param name="accessAdministrationService">访问管理服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>操作成功的无内容响应</returns>
	public static async Task<IResult> DeleteUserApiCredentialAsync(
		[FromRoute] Guid userId,
		[FromRoute] Guid apiCredentialId,
		IAccessAdministrationService accessAdministrationService,
		CancellationToken cancellationToken) {
		await accessAdministrationService.DeleteApiCredentialAsync(userId, apiCredentialId, cancellationToken);
		return Results.NoContent();
	}
}