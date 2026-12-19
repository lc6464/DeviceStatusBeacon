using Microsoft.AspNetCore.Identity;

namespace DeviceStatusBeacon.Services;

/// <summary>
/// 访问管理查询服务。
/// </summary>
public sealed partial class AccessAdministrationQueryService(
	DeviceStatusBeaconContext dbContext,
	ILookupNormalizer lookupNormalizer) : IAccessAdministrationQueryService {
	/// <summary>
	/// 访问管理查询片段允许的最大数量。
	/// </summary>
	internal const int MaxAccessQueryCount = 50;
}