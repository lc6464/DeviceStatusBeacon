namespace DeviceStatusBeacon.Api.Devices;

/// <summary>
/// Device 分类 Minimal API 注册扩展方法
/// </summary>
public static class DeviceApiEndpointRouteBuilderExtensions {
	/// <summary>
	/// 为 <see cref="IEndpointRouteBuilder"/> 提供 Device 分类 Minimal API 注册相关的扩展方法组
	/// </summary>
	/// <param name="endpoints">应用 API 路由组</param>
	extension(IEndpointRouteBuilder endpoints) {
		/// <summary>
		/// 注册 Device 相关 Minimal API 端点
		/// </summary>
		/// <returns>当前端点构建器</returns>
		public IEndpointRouteBuilder MapDeviceApiEndpoints() {
			var group = endpoints.MapGroup("/devices")
				.WithTags("Devices");

			/*
			// 创建设备端点，要求 API 凭据具有设备管理权限
			// 设备管理端点暂不开放
			group.MapPost("", DeviceApiHandlers.CreateDeviceAsync)
				.RequireAuthorization(AuthorizationPolicyNames.ApiCredentialDeviceManagement)
				.WithName("CreateDevice");
			*/

			// 设备日志提交端点，允许设备以自身身份提交，允许具有日志提交权限的 API 凭据代设备提交
			group.MapPost("/{deviceId:guid}/logs", DeviceApiHandlers.CreateOnlineLogAsync)
				.WithRateLimit(RateLimitCategory.LogWrite)
				.RequireAuthorization(AuthorizationPolicyNames.LogSubmission)
				.WithName("CreateDeviceOnlineLog");

			// 设备查询端点组，要求 API 凭据具有查询权限
			var queryGroup = group.MapGroup("")
				.WithRateLimit(RateLimitCategory.Read)
				.RequireAuthorization(AuthorizationPolicyNames.ApiCredentialQueryAccess);

			queryGroup.MapGet("", DeviceApiHandlers.GetDevicesAsync)
				.WithName("GetDevices");

			queryGroup.MapGet("/{deviceId:guid}", DeviceApiHandlers.GetDeviceByIdAsync)
				.WithName("GetDeviceById");

			queryGroup.MapGet("/by-name/{deviceName:identityName}", DeviceApiHandlers.GetDeviceByNameAsync)
				.WithName("GetDeviceByName");

			queryGroup.MapGet("/{deviceId:guid}/logs", DeviceApiHandlers.GetDeviceLogsByIdAsync)
				.WithName("GetDeviceLogsById");

			queryGroup.MapGet("/by-name/{deviceName:identityName}/logs", DeviceApiHandlers.GetDeviceLogsByNameAsync)
				.WithName("GetDeviceLogsByName");

			/*
			// 设备管理端点组，要求 API 凭据具有设备管理权限
			var managedDeviceGroup = group.MapGroup("/{deviceId:guid}")
				.RequireAuthorization(AuthorizationPolicyNames.ApiCredentialDeviceManagement);

			managedDeviceGroup.MapPost("/reset-secret-key", DeviceApiHandlers.ResetDeviceSecretKeyAsync)
				.WithName("ResetDeviceSecretKey");

			managedDeviceGroup.MapPut("/name", DeviceApiHandlers.RenameDeviceAsync)
				.WithName("RenameDevice");

			managedDeviceGroup.MapPut("/display-name", DeviceApiHandlers.SetDeviceDisplayNameAsync)
				.WithName("SetDeviceDisplayName");

			managedDeviceGroup.MapPut("/enabled", DeviceApiHandlers.SetDeviceEnabledAsync)
				.WithName("SetDeviceEnabled");

			managedDeviceGroup.MapDelete("", DeviceApiHandlers.DeleteDeviceAsync)
				.WithName("DeleteDevice");
			*/

			return endpoints;
		}

		/// <summary>
		/// 注册设备内部 Minimal API 端点
		/// </summary>
		/// <returns>当前端点构建器</returns>
		public IEndpointRouteBuilder MapDeviceInternalApiEndpoints() {
			endpoints.MapGet("/devices/export", DeviceApiHandlers.ExportDevicesAsync)
				.WithTags("InternalDevices")
				.WithRateLimit(RateLimitCategory.Read)
				.RequireAuthorization(AuthorizationPolicyNames.InteractiveUser)
				.WithName("ExportDevices");

			return endpoints;
		}
	}
}