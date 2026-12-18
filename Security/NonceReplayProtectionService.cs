namespace DeviceStatusBeacon.Security;

/// <summary>
/// 为签名式鉴权提供 nonce 防重放保护的服务
/// </summary>
public interface INonceReplayProtectionService {
	/// <summary>
	/// nonce 清理周期
	/// </summary>
	protected internal static readonly TimeSpan NonceCleanupInterval = TimeSpan.FromSeconds(60);

	/// <summary>
	/// 尝试预留当前鉴权头中的 nonce，以防止后续重放
	/// </summary>
	/// <param name="authHeader">已经通过格式校验与时间戳校验的鉴权头</param>
	/// <returns>如果 nonce 预留成功则返回 true；如果 nonce 已被占用或当前请求已失效则返回 false</returns>
	bool TryReserve(AuthenticationHeaderV1 authHeader);

	/// <summary>
	/// 清理当前已经过期的 nonce 键
	/// </summary>
	void CleanupExpiredNonces();
}

/// <summary>
/// 基于进程内存字典的 nonce 防重放服务
/// </summary>
public sealed class NonceReplayProtectionService : INonceReplayProtectionService {
	/// <summary>
	/// 保护 nonce 的检查、预留和过期清理操作
	/// </summary>
	private readonly Lock _lock = new();

	/// <summary>
	/// 当前已经预留的 nonce 键及其过期时间戳（单位为秒）
	/// </summary>
	private readonly Dictionary<(AuthenticationSchemeV1 Scheme, Guid Identity, string Nonce), long> reservedNonceExpirations = [];

	/// <inheritdoc/>
	public bool TryReserve(AuthenticationHeaderV1 authHeader) {
		var currentTimestamp = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
		var absoluteExpiration = authHeader.Timestamp + ISecurityServiceV1.MaxAllowedTimestampDriftInSeconds;

		// 理论上调用方已经完成了时间戳校验；这里仍补一层兜底，避免把已失效请求写入防重放结构
		if (absoluteExpiration <= currentTimestamp) {
			return false;
		}

		// 以鉴权方案、主体标识和 nonce 组合出唯一键，不同鉴权方案或主体可以独立使用相同的 nonce
		var nonceCacheKey = (authHeader.Scheme, authHeader.Identity, authHeader.Nonce);

		lock (_lock) {
			// 仅拒绝仍在有效期内的重复请求，已过期的记录直接覆盖
			if (reservedNonceExpirations.TryGetValue(nonceCacheKey, out var existingExpiration)
				&& existingExpiration > currentTimestamp) {
				return false;
			}

			reservedNonceExpirations[nonceCacheKey] = absoluteExpiration;
			return true;
		}
	}

	/// <inheritdoc/>
	public void CleanupExpiredNonces() {
		var currentTimestamp = DateTimeOffset.UtcNow.ToUnixTimeSeconds();

		lock (_lock) {
			// 遍历字典找出所有过期的 nonce 键并逐个移除
			foreach (var (key, expiration) in reservedNonceExpirations) {
				if (expiration <= currentTimestamp) {
					reservedNonceExpirations.Remove(key);
				}
			}
		}
	}
}