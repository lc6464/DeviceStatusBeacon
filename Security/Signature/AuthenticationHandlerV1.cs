using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;

namespace DeviceStatusBeacon.Security.Signature;

/// <inheritdoc/>
public class AuthenticationHandlerV1(IOptionsMonitor<AuthenticationSchemeOptions> options,
	ILoggerFactory logger,
	UrlEncoder encoder,
	SecurityServiceV1 securityService,
	NonceReplayProtectionService nonceReplayProtectionService,
	AuthenticationFailureBlockService failureBlock,
	DeviceStatusBeaconContext dbContext) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder) {
	/// <summary>
	/// 当前请求是否在签名校验前被阻断
	/// </summary>
	/// <remarks>
	/// 认证挑战沿用本次请求的阻断判断，避免记录失败后再次查询已更新的阻断状态。
	/// 触发阻断的请求仍返回 401，随后被阻断的请求才返回 429。
	/// </remarks>
	private bool wasSignatureAuthenticationBlocked = false;

	/// <inheritdoc/>
	protected override async Task<AuthenticateResult> HandleAuthenticateAsync() {
		// 尝试从请求头解析出鉴权信息
		var authorizationHeaderValues = Request.Headers.Authorization;
		if (authorizationHeaderValues.Count == 0) {
			return AuthenticateResult.NoResult();
		}

		// 在查询数据库前检查来源是否已被阻断
		if (failureBlock.IsBlocked(Context, AuthenticationFailureKind.Signature)) {
			wasSignatureAuthenticationBlocked = true;
			return AuthenticateResult.Fail("签名认证失败次数过多，请稍后再试");
		}

		if (!AuthenticationHeaderV1.TryParse(authorizationHeaderValues: authorizationHeaderValues, out var authHeader)) {
			return AuthenticateResult.Fail("鉴权信息格式不正确，无法解析");
		}

		// 时间戳验证
		if (!SecurityServiceV1.IsTimestampWithinAllowedDrift(authHeader.Timestamp)) {
			return AuthenticateResult.Fail("鉴权信息时间戳超出允许范围");
		}

		// 解析并查找鉴权实体
		// 使用 AsNoTracking 提高查询性能
		// 即使追踪实体也无法在后续逻辑中 SaveChanges
		// 后续修改实体后调用 Update 方法即可
		IHasProtectedSecretKey? entity = null;
		List<Claim> claims = [
			new(ClaimTypes.NameIdentifier, authHeader.Identity.ToString())
		];

		if (authHeader.Scheme == AuthenticationSchemeV1.Device) {
			// 查询到的设备将被缓存
			var device = await dbContext.Devices.AsNoTracking()
				.SingleOrDefaultAsync(d => d.DeviceId == authHeader.Identity && d.Enabled);

			if (device is null) {
				return RecordFailureAndFail("无法找到指定 DeviceId 的设备实体，或找到的设备实体已被禁用");
			}

			entity = device;
			claims.Add(new(ClaimTypes.Role, "Device"));
		} else if (authHeader.Scheme == AuthenticationSchemeV1.ApiCredential) {
			// 查询到的 API 凭据将被缓存
			var apiCredential = await dbContext.ApiCredentials.AsNoTracking()
				.SingleOrDefaultAsync(c => c.ApiCredentialId == authHeader.Identity && c.Enabled);

			if (apiCredential is null) {
				return RecordFailureAndFail("无法找到指定 ApiCredentialId 的 API 凭据实体，或找到的 API 凭据实体已被禁用");
			}

			entity = apiCredential;
			claims.Add(new(ClaimTypes.Role, apiCredential.Role.ToString()));
		} else {
			// 代码逻辑上不应到达此处
			throw new InvalidOperationException("不支持的鉴权方案");
		}

		// 签名验证
		var signatureBasis = SignatureBasisV1.FromHttpRequest(Request, authHeader.Timestamp, authHeader.Nonce);
		if (!securityService.VerifySignature(entity, signatureBasis, authHeader.SignatureBase64)) {
			return RecordFailureAndFail("鉴权签名验证失败");
		}

		// 仅在签名验证通过后预留 nonce，避免无效请求占用防重放窗口
		// 重复提交或验证期间过期的请求仍会被拒绝，但不累计认证失败次数，避免客户端重试影响同一出口的其他设备
		if (!nonceReplayProtectionService.TryReserve(authHeader)) {
			return AuthenticateResult.Fail("鉴权 nonce 已被使用，当前请求疑似重放");
		}

		// 缓存查询到的实体
		Context.Items[HttpContextAuthenticationExtensions.AuthenticatedEntityItemKey] = entity;

		// 构建认证票据
		ClaimsIdentity identity = new(claims, Scheme.Name);
		ClaimsPrincipal principal = new(identity);
		return AuthenticateResult.Success(new(principal, Scheme.Name));
	}

	/// <inheritdoc/>
	/// <remarks>
	/// 如果当前请求在签名校验前已被阻断，则返回 HTTP 429。
	/// 其他情况交由基类处理，返回 HTTP 401。
	/// </remarks>
	protected override Task HandleChallengeAsync(AuthenticationProperties properties) {
		if (!wasSignatureAuthenticationBlocked) {
			return base.HandleChallengeAsync(properties);
		}

		Response.StatusCode = StatusCodes.Status429TooManyRequests;
		return Task.CompletedTask;
	}

	/// <summary>
	/// 记录当前来源的签名认证失败并返回失败结果
	/// </summary>
	/// <remarks>
	/// 仅在设备或凭据不存在、已禁用或签名校验失败时调用。
	/// 认证头解析、时间戳和 nonce 校验失败不计入阻断次数。
	/// </remarks>
	/// <param name="message">认证失败原因</param>
	/// <returns>包含指定失败原因的认证结果</returns>
	private AuthenticateResult RecordFailureAndFail(string message) {
		failureBlock.RecordFailure(Context, AuthenticationFailureKind.Signature);
		return AuthenticateResult.Fail(message);
	}
}