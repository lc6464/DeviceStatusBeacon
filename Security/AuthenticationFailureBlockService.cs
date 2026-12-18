using System.Net;
using Microsoft.Extensions.Caching.Memory;

namespace DeviceStatusBeacon.Security;

/// <summary>
/// 认证失败阻断的分类
/// </summary>
public enum AuthenticationFailureKind {
	/// <summary>
	/// 交互式登录
	/// </summary>
	Login,

	/// <summary>
	/// 签名认证
	/// </summary>
	Signature
}

/// <summary>
/// 登录与签名认证失败的统计及阻断配置
/// </summary>
/// <param name="Enabled">是否启用认证失败阻断</param>
/// <param name="LoginFailureLimit">窗口内触发登录阻断的失败次数</param>
/// <param name="SignatureFailureLimit">窗口内触发签名阻断的失败次数</param>
/// <param name="Window">累计认证失败次数的滑动窗口时长</param>
/// <param name="BlockDuration">达到阈值后阻断新尝试的时长</param>
public sealed record AuthenticationFailureBlockingConfiguration(
	bool Enabled,
	int LoginFailureLimit,
	int SignatureFailureLimit,
	TimeSpan Window,
	TimeSpan BlockDuration);

/// <summary>
/// 在当前实例内按来源地址分别统计登录与签名认证失败
/// </summary>
/// <param name="configuration">应用启动时读取的认证失败阻断配置</param>
public sealed class AuthenticationFailureBlockService(AuthenticationFailureBlockingConfiguration configuration) : IDisposable {
	/// <summary>
	/// 所有已阻断的来源共用的缓存值
	/// </summary>
	/// <remarks>达到失败次数上限后，用此标记替换失败时间戳队列，阻断期限由各缓存项分别维护。</remarks>
	private static readonly object BlockedMarker = new();

	/// <summary>
	/// 按来源 IP 地址和认证类别保存失败时间戳及阻断状态的独立缓存
	/// </summary>
	/// <remarks>
	/// 每个来源地址和认证类别的组合占一个缓存项，失败记录和阻断标记的大小均设为 1，
	/// 因此容量上限按组合数量计算。同一地址的登录和签名认证分别占用一个名额。
	/// </remarks>
	private readonly MemoryCache failureCache = new(new MemoryCacheOptions { SizeLimit = 16384 });

	/// <summary>
	/// 失败时间戳队列的缓存选项
	/// </summary>
	/// <remarks>每次记录失败时重新写入队列，最后一次失败移出统计窗口后，整个队列即可过期。</remarks>
	private readonly MemoryCacheEntryOptions failureEntryOptions = new() {
		Size = 1,
		AbsoluteExpirationRelativeToNow = configuration.Window
	};

	/// <summary>
	/// 阻断标记的缓存选项
	/// </summary>
	/// <remarks>阻断时长从达到失败次数上限时起算。缓存容量不足时，优先驱逐尚未触发阻断的失败记录。</remarks>
	private readonly MemoryCacheEntryOptions blockEntryOptions = new() {
		Size = 1,
		AbsoluteExpirationRelativeToNow = configuration.BlockDuration,
		Priority = CacheItemPriority.High
	};

	/// <summary>
	/// 保护失败时间戳队列的读写及阻断状态更新的互斥锁
	/// </summary>
	/// <remarks>同一来源的并发请求必须依次完成读取、计数和写回，避免覆盖彼此的失败记录。</remarks>
	private readonly Lock syncRoot = new();

	/// <summary>
	/// 检查指定来源的登录或签名认证是否已被阻断
	/// </summary>
	/// <param name="context">请求上下文，用于获取远程地址</param>
	/// <param name="kind">需要检查阻断状态的认证类别</param>
	/// <returns>当前请求的来源地址是否已在指定认证类别下被阻断</returns>
	public bool IsBlocked(HttpContext context, AuthenticationFailureKind kind) =>
		IsBlocked(context.Connection.RemoteIpAddress, kind);

	/// <summary>
	/// 检查指定来源的登录或签名认证是否已被阻断
	/// </summary>
	/// <param name="address">可信转发头处理后的远程地址</param>
	/// <param name="kind">需要检查阻断状态的认证类别</param>
	/// <returns>指定来源地址是否已在该认证类别下被阻断</returns>
	public bool IsBlocked(IPAddress? address, AuthenticationFailureKind kind) {
		if (!configuration.Enabled || address is null) {
			return false;
		}

		lock (syncRoot) {
			return ReferenceEquals(failureCache.Get((address, kind)), BlockedMarker);
		}
	}

	/// <summary>
	/// 记录一次认证失败，滑动窗口内的失败次数达到上限时阻断同一来源的同类认证
	/// </summary>
	/// <param name="context">请求上下文，用于获取远程地址</param>
	/// <param name="kind">本次失败的认证类别</param>
	/// <exception cref="ArgumentOutOfRangeException">不支持指定的认证类别</exception>
	public void RecordFailure(HttpContext context, AuthenticationFailureKind kind) =>
		RecordFailure(context.Connection.RemoteIpAddress, kind);

	/// <summary>
	/// 记录一次认证失败，滑动窗口内的失败次数达到上限时阻断同一来源的同类认证
	/// </summary>
	/// <param name="address">可信转发头处理后的远程地址</param>
	/// <param name="kind">本次失败的认证类别</param>
	/// <exception cref="ArgumentOutOfRangeException">不支持指定的认证类别</exception>
	public void RecordFailure(IPAddress? address, AuthenticationFailureKind kind) {
		if (!configuration.Enabled || address is null) {
			return;
		}

		var limit = kind switch {
			AuthenticationFailureKind.Login => configuration.LoginFailureLimit,
			AuthenticationFailureKind.Signature => configuration.SignatureFailureLimit,
			_ => throw new ArgumentOutOfRangeException(nameof(kind))
		};

		lock (syncRoot) {
			var key = (address, kind);
			var entry = failureCache.Get(key);

			// 阻断生效前已开始验证的请求即使失败，也不延长当前阻断时间
			if (ReferenceEquals(entry, BlockedMarker)) {
				return;
			}

			var failureTimestamps = entry as Queue<long> ?? new();
			var now = TimeProvider.System.GetTimestamp();

			// 移除统计窗口之外的失败记录，再计入本次失败
			while (failureTimestamps.TryPeek(out var first)
				&& TimeProvider.System.GetElapsedTime(first, now) >= configuration.Window) {
				failureTimestamps.Dequeue();
			}

			if (failureTimestamps.Count + 1 >= limit) {
				failureCache.Set(key, BlockedMarker, blockEntryOptions);
				return;
			}

			failureTimestamps.Enqueue(now);
			failureCache.Set(key, failureTimestamps, failureEntryOptions);
		}
	}

	/// <inheritdoc/>
	public void Dispose() => failureCache.Dispose();
}