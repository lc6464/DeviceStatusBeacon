using System.Diagnostics.CodeAnalysis;
using System.Security.Claims;

namespace DeviceStatusBeacon.Extensions;

/// <summary>
/// 为主体类型、角色和当前登录主体提供扩展方法
/// </summary>
public static class PrincipalExtensions {
	/// <summary>
	/// 为 <see cref="PrincipalKind"/> 提供主体类型相关的扩展方法组
	/// </summary>
	/// <param name="kind">主体类型</param>
	extension(PrincipalKind kind) {
		/// <summary>
		/// 获取主体类型名称
		/// </summary>
		/// <remarks>
		/// 在查询结果投影中调用此方法，由应用程序转换枚举名称，避免 EF Core 生成 SQL CASE 表达式。
		/// 在 EF Core 表达式树之外的场景中请直接使用 <see cref="Enum.ToString()"/> 方法获取枚举名称。
		/// </remarks>
		/// <returns>主体类型名称</returns>
		public string GetName() => kind.ToString();
	}

	/// <summary>
	/// 为 <see cref="PrincipalRole"/> 值提供权限语义判断相关的扩展方法组
	/// </summary>
	/// <param name="role">当前要判定能力边界的角色值</param>
	extension(PrincipalRole? role) {
		/// <summary>
		/// 判断当前角色是否具备所有设备数据读取能力
		/// </summary>
		/// <returns>如果具备所有设备数据读取能力，则返回 true；否则返回 false</returns>
		public bool CanQueryAllDevices() => role.GetDeviceQueryScope() == PrincipalQueryScope.Full;

		/// <summary>
		/// 判断当前角色是否具备设备管理能力
		/// </summary>
		/// <returns>如果具备设备管理能力，则返回 true；否则返回 false</returns>
		public bool CanManageDevices() =>
			role is PrincipalRole.DeviceManager or PrincipalRole.Administrator;

		/// <summary>
		/// 判断当前角色是否为管理员
		/// </summary>
		/// <returns>如果角色为管理员，则返回 true；否则返回 false</returns>
		public bool IsAdministrator() => role == PrincipalRole.Administrator;

		/// <summary>
		/// 获取当前角色对应的设备查询范围枚举值
		/// </summary>
		/// <returns>当前角色对应的设备查询范围枚举值</returns>
		public PrincipalQueryScope GetDeviceQueryScope() =>
			role switch {
				PrincipalRole.FullQuery or PrincipalRole.DeviceManager or PrincipalRole.Administrator => PrincipalQueryScope.Full,
				PrincipalRole.LimitedQuery => PrincipalQueryScope.Limited,
				_ => PrincipalQueryScope.Unknown
			};

		/// <summary>
		/// 获取当前角色对应的设备查询范围文本
		/// </summary>
		/// <returns>用于页面展示的设备查询范围文本</returns>
		public string GetDeviceQueryScopeText() => role.GetDeviceQueryScope().GetText();
	}

	/// <summary>
	/// 为 <see cref="ClaimsPrincipal"/> 提供交互式后台会话判定相关的扩展方法组
	/// </summary>
	/// <param name="principal">当前待分析认证身份的主体对象</param>
	extension(ClaimsPrincipal principal) {
		/// <summary>
		/// 判断当前主体是否持有 Identity Cookie 交互式登录会话
		/// </summary>
		/// <returns>如果当前主体持有交互式登录会话，则返回 true；否则返回 false</returns>
		public bool HasInteractiveUserSession() =>
			principal.Identities.Any(identity =>
				identity.IsAuthenticated
				&& identity.AuthenticationType == AuthenticationSchemeNames.IdentityCookie);

		/// <summary>
		/// 获取当前登录用户的 ID
		/// </summary>
		/// <returns>用户 ID，主体不是用户或缺少有效 ID 时返回 null</returns>
		public Guid? GetAuthenticatedUserId() =>
			principal.GetAuthenticatedPrincipalInfo() is (PrincipalKind.User, var userId, _) ? userId : null;

		/// <summary>
		/// 获取当前已认证主体的业务类型、主体 ID 与管理角色
		/// </summary>
		/// <returns>当前已认证主体的业务类型、主体 ID 与管理角色</returns>
		public (PrincipalKind Kind, Guid? PrincipalId, PrincipalRole? Role) GetAuthenticatedPrincipalInfo() {
			var signatureIdentity = principal.Identities.FirstOrDefault(identity =>
				identity.IsAuthenticated
				&& identity.AuthenticationType == AuthenticationSchemeNames.Signature);

			if (signatureIdentity is not null) {
				var principalId = signatureIdentity.ReadPrincipalId();
				if (signatureIdentity.HasClaim(ClaimTypes.Role, "Device")) {
					return (PrincipalKind.Device, principalId, null);
				}

				// 如果主体是签名式 API 凭据，则读取其管理角色，设计上其不可能为 null
				var role = signatureIdentity.ReadPrincipalRole()
					?? throw new InvalidOperationException("签名式 API 凭据主体缺少合法的管理角色声明。");
				return (PrincipalKind.ApiCredential, principalId, role);
			}

			var userIdentity = principal.Identities.FirstOrDefault(identity =>
				identity.IsAuthenticated
				&& identity.AuthenticationType == AuthenticationSchemeNames.IdentityCookie);

			return userIdentity is null
				? (PrincipalKind.Unknown, null, null)
				: (PrincipalKind.User, userIdentity.ReadPrincipalId(), userIdentity.ReadPrincipalRole(PrincipalRole.LimitedQuery));
		}
	}

	extension(ClaimsIdentity identity) {
		/// <summary>
		/// 从认证身份中读取主体 ID
		/// </summary>
		/// <param name="identity">认证身份</param>
		/// <returns>主体 ID；如果身份中不包含合法主体 ID，则返回 null</returns>
		private Guid? ReadPrincipalId() {
			var rawPrincipalId = identity.FindFirst(ClaimTypes.NameIdentifier)?.Value;
			return Guid.TryParse(rawPrincipalId, out var principalId) ? principalId : null;
		}

		/// <summary>
		/// 从认证身份中读取管理角色
		/// </summary>
		/// <param name="identity">认证身份</param>
		/// <param name="defaultRole">未找到合法管理角色时使用的默认角色，默认为 null</param>
		/// <returns>管理角色；如果未找到合法管理角色，则返回默认角色</returns>
		private PrincipalRole? ReadPrincipalRole(PrincipalRole? defaultRole = null) {
			PrincipalRole? role = null;

			var roleClaims = identity.FindAll(ClaimTypes.Role);
			foreach (var claim in roleClaims) {
				if (!PrincipalRole.TryParse(claim.Value, out var parsedRole)) {
					continue;
				}

				if (role is not null) {
					throw new InvalidOperationException($"当前登录主体包含多个管理角色声明，无法确定最终角色：{string.Join(", ", roleClaims.Select(claim => claim.Value))}");
				}
				role = parsedRole;
			}

			return role ?? defaultRole;
		}
	}

	/// <summary>
	/// 为 <see cref="PrincipalQueryScope"/> 提供设备查询范围文本描述的扩展方法组
	/// </summary>
	/// <param name="scope">当前要获取文本描述的设备查询范围枚举值</param>
	extension(PrincipalQueryScope scope) {
		/// <summary>
		/// 获取当前设备查询范围对应的文本描述
		/// </summary>
		/// <returns>用于页面展示的设备查询范围文本</returns>
		public string GetText() =>
			scope switch {
				PrincipalQueryScope.Full => "全部设备",
				PrincipalQueryScope.Limited => "部分设备",
				_ => "未知权限"
			};
	}

	/// <summary>
	/// 为 <see cref="TEnum"/> 提供枚举值定义判定的扩展方法组
	/// </summary>
	/// <param name="value">当前要判定是否为已定义枚举值的枚举实例</param>
	extension<TEnum>(TEnum value) where TEnum : struct, Enum {
		/// <summary>
		/// 判断当前枚举值是否为已定义的枚举值
		/// </summary>
		/// <returns>如果当前枚举值已定义，则返回 true；否则返回 false</returns>
		public bool IsDefined() => Enum.IsDefined(value);
	}

	/// <summary>
	/// 为 <see cref="PrincipalRole"/> 提供字符串解析为主体角色的扩展方法组
	/// </summary>
	extension(PrincipalRole) {
		/// <summary>
		/// 尝试将字符串解析为已定义的主体角色
		/// </summary>
		/// <param name="roleString">角色字符串</param>
		/// <param name="role">解析得到的主体角色</param>
		/// <returns>如果字符串能解析为已定义的主体角色，则返回 true；否则返回 false</returns>
		public static bool TryParse(string? roleString, out PrincipalRole role) {
			var result = Enum.TryParse(roleString, true, out role) && role.IsDefined();
			if (!result) {
				role = default;
			}
			return result;
		}

		/// <summary>
		/// 尝试将字符串解析为已定义的主体角色
		/// </summary>
		/// <param name="roleString">角色字符串</param>
		/// <param name="role">解析得到的主体角色</param>
		/// <returns>如果字符串能解析为已定义的主体角色，则返回 true；否则返回 false</returns>
		public static bool TryParseOrNull(string? roleString, [NotNullWhen(true)] out PrincipalRole? role) {
			var result = TryParse(roleString, out var parsedRole);
			role = result ? parsedRole : null;
			return result;
		}
	}
}