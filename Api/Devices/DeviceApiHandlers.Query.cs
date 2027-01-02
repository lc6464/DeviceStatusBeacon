using DeviceStatusBeacon.Api.Logs;
using Microsoft.AspNetCore.Mvc;

namespace DeviceStatusBeacon.Api.Devices;

internal static partial class DeviceApiHandlers {
	/// <summary>
	/// 获取当前主体可读取的设备列表
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="deviceStatusQueryService">设备状态查询服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <param name="q">设备名称或显示名称筛选关键字</param>
	/// <param name="pageNumber">页码</param>
	/// <param name="pageSize">每页数量</param>
	/// <returns>设备列表 API 响应</returns>
	public static async Task<DeviceListApiResponse> GetDevicesAsync(
		HttpContext context,
		IDeviceStatusQueryService deviceStatusQueryService,
		CancellationToken cancellationToken,
		string? q = null,
		int pageNumber = 1,
		int pageSize = 20) {
		var devices = await deviceStatusQueryService.GetDevicesAsync(
			context.User,
			q,
			pageNumber,
			pageSize,
			cancellationToken);

		return DeviceListApiResponse.FromData(devices);
	}

	/// <summary>
	/// 导出当前主体可读取的设备列表
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="deviceStatusQueryService">设备状态查询服务</param>
	/// <param name="count">导出条目数</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <param name="q">设备名称或显示名称筛选关键字</param>
	/// <returns>设备列表 CSV 文件响应</returns>
	public static Task<IResult> ExportDevicesAsync(
		HttpContext context,
		IDeviceStatusQueryService deviceStatusQueryService,
		int count,
		CancellationToken cancellationToken,
		string? q = null) {
		var devices = deviceStatusQueryService.GetDevicesForExport(
			context.User, q, count);

		return ApiCsvResults.FromDevicesAsync(devices, cancellationToken);
	}

	/// <summary>
	/// 按设备 ID 获取单个设备详情
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="deviceId">设备 ID</param>
	/// <param name="deviceStatusQueryService">设备状态查询服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>设备详情 API 响应或统一错误响应</returns>
	public static async Task<IResult> GetDeviceByIdAsync(
		HttpContext context,
		[FromRoute] Guid deviceId,
		IDeviceStatusQueryService deviceStatusQueryService,
		CancellationToken cancellationToken) {
		var session = deviceStatusQueryService.CreateQuerySession(context.User);
		var deviceDetails = await deviceStatusQueryService.GetDeviceDetailsByIdAsync(
			session,
			deviceId,
			cancellationToken);

		return deviceDetails is null ? ApiProblemResults.DeviceNotFound(context) : Results.Ok(deviceDetails);
	}

	/// <summary>
	/// 按设备名称获取单个设备详情
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="deviceName">设备名称</param>
	/// <param name="deviceStatusQueryService">设备状态查询服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>设备详情 API 响应或统一错误响应</returns>
	public static async Task<IResult> GetDeviceByNameAsync(
		HttpContext context,
		[FromRoute] string deviceName,
		IDeviceStatusQueryService deviceStatusQueryService,
		CancellationToken cancellationToken) {
		var session = deviceStatusQueryService.CreateQuerySession(context.User);
		var deviceDetails = await deviceStatusQueryService.GetDeviceDetailsByNameAsync(
			session,
			deviceName,
			cancellationToken);

		return deviceDetails is null ? ApiProblemResults.DeviceNotFound(context) : Results.Ok(deviceDetails);
	}

	/// <summary>
	/// 按设备 ID 获取日志列表
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="deviceId">设备 ID</param>
	/// <param name="deviceStatusQueryService">设备状态查询服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <param name="from">开始时间，包含此时间</param>
	/// <param name="to">结束时间，不包含此时间</param>
	/// <param name="pageNumber">页码</param>
	/// <param name="pageSize">每页数量</param>
	/// <returns>日志列表 API 响应</returns>
	public static async Task<LogListApiResponse> GetDeviceLogsByIdAsync(
		HttpContext context,
		[FromRoute] Guid deviceId,
		IDeviceStatusQueryService deviceStatusQueryService,
		CancellationToken cancellationToken,
		DateTimeOffset? from = null,
		DateTimeOffset? to = null,
		int pageNumber = 1,
		int pageSize = 20) {
		var logs = await deviceStatusQueryService.GetLogsByDeviceIdAsync(
			context.User,
			deviceId,
			pageNumber,
			pageSize,
			from,
			to,
			cancellationToken);

		return LogListApiResponse.FromData(logs);
	}

	/// <summary>
	/// 按设备名称获取日志列表
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="deviceName">设备名称</param>
	/// <param name="deviceStatusQueryService">设备状态查询服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <param name="from">开始时间，包含此时间</param>
	/// <param name="to">结束时间，不包含此时间</param>
	/// <param name="pageNumber">页码</param>
	/// <param name="pageSize">每页数量</param>
	/// <returns>日志列表 API 响应</returns>
	public static async Task<LogListApiResponse> GetDeviceLogsByNameAsync(
		HttpContext context,
		[FromRoute] string deviceName,
		IDeviceStatusQueryService deviceStatusQueryService,
		CancellationToken cancellationToken,
		DateTimeOffset? from = null,
		DateTimeOffset? to = null,
		int pageNumber = 1,
		int pageSize = 20) {
		var logs = await deviceStatusQueryService.GetLogsByDeviceNameAsync(
			context.User,
			deviceName,
			pageNumber,
			pageSize,
			from,
			to,
			cancellationToken);

		return LogListApiResponse.FromData(logs);
	}
}