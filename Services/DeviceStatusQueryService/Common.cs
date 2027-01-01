using System.Security.Claims;
using Microsoft.AspNetCore.Identity;

namespace DeviceStatusBeacon.Services;

/// <summary>
/// 设备状态查询服务。
/// </summary>
public sealed partial class DeviceStatusQueryService(DeviceStatusBeaconContext dbContext, ILookupNormalizer lookupNormalizer) : IDeviceStatusQueryService {
	/// <summary>
	/// 首页摘要中展示的设备数量。
	/// </summary>
	private const int DashboardDeviceActivityCount = 8;

	/// <summary>
	/// Dashboard 中“近期活跃设备”统计使用的时间窗口（小时）。
	/// </summary>
	private const int DashboardRecentActiveWindowHours = 24;

	/// <summary>
	/// 设备查询允许的最大分页大小。
	/// </summary>
	private const int MaxDeviceQueryCount = 50;

	/// <summary>
	/// 日志查询允许的最大分页大小。
	/// </summary>
	internal const int MaxLogQueryCount = 100;

	/// <summary>
	/// 单设备详情中返回的最近日志数量。
	/// </summary>
	private const int DeviceDetailsRecentLogCount = 5;

	/// <summary>
	/// 单次导出的最大条目数
	/// </summary>
	internal const int MaxExportCount = 10_000;

	/// <inheritdoc/>
	public DeviceStatusQuerySession CreateQuerySessionAsync(ClaimsPrincipal principal) {
		var (principalKind, principalId, role) = principal.GetAuthenticatedPrincipalInfo();
		var queryPrincipalKind = principalKind switch {
			PrincipalKind.User => DeviceStatusQueryPrincipalKind.User,
			PrincipalKind.ApiCredential => DeviceStatusQueryPrincipalKind.ApiCredential,
			_ => DeviceStatusQueryPrincipalKind.Unknown
		};

		var userName = principal.Identity?.Name ?? string.Empty;
		var displayName = principal.FindFirstValue(ClaimTypes.GivenName);

		return new(
			PrincipalId: principalId,
			PrincipalKind: queryPrincipalKind,
			UserName: userName,
			DisplayName: displayName,
			Role: role);
	}

	/// <inheritdoc/>
	public DeviceStatusQuerySession CreatePrivilegedQuerySession(string userName = "CLI") =>
		new(
			PrincipalId: null,
			PrincipalKind: DeviceStatusQueryPrincipalKind.Privileged,
			UserName: userName,
			DisplayName: null,
			Role: PrincipalRole.Administrator);

	/// <summary>
	/// 创建设备名称查找条件。
	/// </summary>
	/// <param name="deviceName">原始设备名称</param>
	/// <returns>设备名称查找条件</returns>
	private IdentityNameLookup CreateDeviceNameLookup(string deviceName) =>
		IdentityNameLookup.TryCreate(deviceName, lookupNormalizer)
			?? throw new DeviceStatusQueryException(StatusCodes.Status422UnprocessableEntity, $"设备名称格式无效，长度应当在 {IdentityNameRules.MinimumLength} 到 {IdentityNameRules.MaximumLength} 个字符之内，只能包含字母、数字、下划线和连字符，且首尾必须是字母或数字");

	/// <summary>
	/// 校验导出条目数
	/// </summary>
	/// <param name="count">导出条目数</param>
	private static void ValidateExportCount(int count) {
		if (count is < 1 or > MaxExportCount) {
			throw new DeviceStatusQueryException(StatusCodes.Status422UnprocessableEntity, $"导出条目数应当在 1 到 {MaxExportCount} 之间");
		}
	}
}