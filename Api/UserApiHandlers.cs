using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Mvc;

namespace DeviceStatusBeacon.Api;

/// <summary>
/// 用户管理内部 API 处理方法
/// </summary>
internal static class UserApiHandlers {
	/// <summary>
	/// 查询可添加到用户授权范围的设备
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="userId">目标用户 ID</param>
	/// <param name="accessAdministrationQueryService">访问管理查询服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <param name="q">设备名称或显示名称筛选关键字</param>
	/// <param name="pageNumber">页码</param>
	/// <param name="pageSize">每页数量</param>
	/// <returns>可添加的设备列表页数据或统一错误响应</returns>
	public static async Task<IResult> GetAvailableDevicesAsync(
		HttpContext context,
		[FromRoute] Guid userId,
		IAccessAdministrationQueryService accessAdministrationQueryService,
		CancellationToken cancellationToken,
		string? q = null,
		int pageNumber = 1,
		int pageSize = 20) {
		var devices = await accessAdministrationQueryService.GetAvailableDevicesAsync(
			userId,
			q,
			pageNumber,
			pageSize,
			cancellationToken);

		return devices is null ? ApiProblemResults.UserNotFound(context) : Results.Ok(devices);
	}

	/// <summary>
	/// 更新用户授权的设备范围
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="userId">目标用户 ID</param>
	/// <param name="request">用户设备授权更新请求</param>
	/// <param name="accessAdministrationService">访问管理服务</param>
	/// <param name="antiforgery">防伪令牌服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>更新成功结果或统一错误响应</returns>
	public static async Task<IResult> SetUserAuthorizedDevicesAsync(
		HttpContext context,
		[FromRoute] Guid userId,
		SetUserAuthorizedDevicesCommand request,
		IAccessAdministrationService accessAdministrationService,
		IAntiforgery antiforgery,
		CancellationToken cancellationToken) {
		try {
			await antiforgery.ValidateRequestAsync(context);
			await accessAdministrationService.SetUserAuthorizedDevicesAsync(userId, request, cancellationToken);
			return Results.NoContent();
		} catch (AntiforgeryValidationException) {
			return ApiProblemResults.InvalidAntiforgeryToken(context);
		} catch (AccessAdministrationException e) {
			return ApiProblemResults.FromServiceException(context, e);
		}
	}
}