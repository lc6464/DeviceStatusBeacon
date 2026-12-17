using System.Net;

namespace DeviceStatusBeacon.Services.Contracts;

/// <summary>
/// 在线日志上报的地址列表。
/// </summary>
public sealed class ReportedAddressList {
	/// <summary>
	/// 单次上报允许的最大地址数量。
	/// </summary>
	public const int MaxCount = 16;

	/// <summary>
	/// 地址解析或校验失败时的错误信息。
	/// </summary>
	public string? ErrorMessage { get; }

	/// <summary>
	/// 已通过校验的上报地址。
	/// </summary>
	internal List<IPAddress> Value => ErrorMessage is null ? field : throw new InvalidOperationException(ErrorMessage);

	private ReportedAddressList(List<IPAddress> addresses, string? errorMessage) {
		Value = addresses;
		ErrorMessage = errorMessage;
	}

	/// <summary>
	/// 创建上报地址列表并检查地址集合约束。
	/// </summary>
	internal static ReportedAddressList Create(List<IPAddress> addresses, string? errorMessage = null) {
		if (errorMessage is not null) {
			return new(addresses, errorMessage);
		}

		if (addresses.Count is < 1 or > MaxCount) {
			return new(addresses, $"上报地址数量必须在 1 到 {MaxCount} 个之间。");
		}

		HashSet<IPAddress> uniqueAddresses = [];
		foreach (var address in addresses) {
			if (!uniqueAddresses.Add(address)) {
				return new(addresses, $"上报地址 {address} 重复，请检查地址列表。");
			}
		}

		return new(addresses, null);
	}
}