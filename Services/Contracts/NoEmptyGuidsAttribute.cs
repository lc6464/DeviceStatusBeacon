using System.ComponentModel.DataAnnotations;

namespace DeviceStatusBeacon.Services.Contracts;

/// <summary>
/// 验证授权 ID 集合中不包含 <see cref="Guid.Empty"/>
/// </summary>
[AttributeUsage(AttributeTargets.Property)]
internal sealed class NoEmptyGuidsAttribute : ValidationAttribute {
	/// <summary>
	/// 检查集合中的每个 ID 是否均为非空 GUID
	/// </summary>
	/// <param name="value">待校验的授权 ID 集合</param>
	/// <returns>未提供集合或集合中不含空 GUID 时返回 true</returns>
	public override bool IsValid(object? value) =>
		value is null || (value is IEnumerable<Guid> ids && !ids.Contains(Guid.Empty));
}