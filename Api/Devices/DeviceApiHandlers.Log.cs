using Microsoft.AspNetCore.Mvc;

namespace DeviceStatusBeacon.Api.Devices;

/// <summary>
/// Device 相关 Minimal API 处理逻辑
/// </summary>
internal static partial class DeviceApiHandlers {
	/// <summary>
	/// 为指定设备创建在线日志
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="deviceId">路由中指定的目标设备 ID</param>
	/// <param name="request">在线日志创建请求</param>
	/// <param name="onlineLogManagementService">在线日志管理服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>创建成功结果或统一错误响应</returns>
	public static async Task<IResult> CreateOnlineLogAsync(
		HttpContext context,
		[FromRoute] Guid deviceId,
		CreateOnlineLogCommand request,
		OnlineLogManagementService onlineLogManagementService,
		CancellationToken cancellationToken) {
		var commandResult = await onlineLogManagementService.CreateAsync(
			deviceId,
			request,
			context.Connection.RemoteIpAddress,
			interactiveUserId: null,
			context.GetAuthenticatedSignatureEntity(),
			cancellationToken);

		return Results.CreatedAtRoute("GetOnlineLogById", new {
			onlineLogId = commandResult.OnlineLogId
		}, commandResult);
	}
}