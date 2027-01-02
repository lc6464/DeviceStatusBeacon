using Microsoft.AspNetCore.Mvc;

namespace DeviceStatusBeacon.Api.Devices;

internal static partial class DeviceApiHandlers {
	/// <summary>
	/// 创建新设备
	/// </summary>
	/// <param name="request">设备创建请求</param>
	/// <param name="deviceAdministrationService">设备管理服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>创建成功结果</returns>
	public static async Task<IResult> CreateDeviceAsync(
		CreateDeviceCommand request,
		IDeviceAdministrationService deviceAdministrationService,
		CancellationToken cancellationToken) {
		var commandResult = await deviceAdministrationService.CreateAsync(request, cancellationToken);
		return Results.CreatedAtRoute("GetDeviceById", new {
			deviceId = commandResult.DeviceId
		}, commandResult);
	}

	/// <summary>
	/// 重置指定设备的操作密钥
	/// </summary>
	/// <param name="deviceId">设备 ID</param>
	/// <param name="deviceAdministrationService">设备管理服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>重置成功结果</returns>
	public static Task<ResetDeviceSecretKeyCommandResult> ResetDeviceSecretKeyAsync(
		[FromRoute] Guid deviceId,
		IDeviceAdministrationService deviceAdministrationService,
		CancellationToken cancellationToken) =>
		deviceAdministrationService.ResetSecretKeyAsync(deviceId, cancellationToken);

	/// <summary>
	/// 重命名指定设备
	/// </summary>
	/// <param name="deviceId">设备 ID</param>
	/// <param name="request">设备重命名请求</param>
	/// <param name="deviceAdministrationService">设备管理服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>操作成功的无正文响应</returns>
	public static async Task<IResult> RenameDeviceAsync(
		[FromRoute] Guid deviceId,
		RenameDeviceCommand request,
		IDeviceAdministrationService deviceAdministrationService,
		CancellationToken cancellationToken) {
		await deviceAdministrationService.RenameAsync(deviceId, request, cancellationToken);
		return Results.NoContent();
	}

	/// <summary>
	/// 更新指定设备的显示名称
	/// </summary>
	/// <param name="deviceId">设备 ID</param>
	/// <param name="request">显示名称更新请求</param>
	/// <param name="deviceAdministrationService">设备管理服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>操作成功的无正文响应</returns>
	public static async Task<IResult> SetDeviceDisplayNameAsync(
		[FromRoute] Guid deviceId,
		SetDeviceDisplayNameCommand request,
		IDeviceAdministrationService deviceAdministrationService,
		CancellationToken cancellationToken) {
		await deviceAdministrationService.SetDisplayNameAsync(deviceId, request, cancellationToken);
		return Results.NoContent();
	}

	/// <summary>
	/// 更新指定设备的启用状态
	/// </summary>
	/// <param name="deviceId">设备 ID</param>
	/// <param name="request">启用状态更新请求</param>
	/// <param name="deviceAdministrationService">设备管理服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>操作成功的无正文响应</returns>
	public static async Task<IResult> SetDeviceEnabledAsync(
		[FromRoute] Guid deviceId,
		SetDeviceEnabledCommand request,
		IDeviceAdministrationService deviceAdministrationService,
		CancellationToken cancellationToken) {
		await deviceAdministrationService.SetEnabledAsync(deviceId, request, cancellationToken);
		return Results.NoContent();
	}

	/// <summary>
	/// 删除指定设备
	/// </summary>
	/// <param name="deviceId">设备 ID</param>
	/// <param name="deviceAdministrationService">设备管理服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>操作成功的无正文响应</returns>
	public static async Task<IResult> DeleteDeviceAsync(
		[FromRoute] Guid deviceId,
		IDeviceAdministrationService deviceAdministrationService,
		CancellationToken cancellationToken) {
		await deviceAdministrationService.DeleteAsync(deviceId, cancellationToken);
		return Results.NoContent();
	}
}