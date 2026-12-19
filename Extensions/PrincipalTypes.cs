namespace DeviceStatusBeacon.Extensions;

/// <summary>
/// 主体类型
/// </summary>
public enum PrincipalKind {
	/// <summary>
	/// 交互式后台用户
	/// </summary>
	User,

	/// <summary>
	/// 签名式 API 凭据
	/// </summary>
	ApiCredential,

	/// <summary>
	/// 签名式设备主体
	/// </summary>
	Device,

	/// <summary>
	/// 未识别的认证主体
	/// </summary>
	Unknown
}

/// <summary>
/// 主体的设备查询范围
/// </summary>
public enum PrincipalQueryScope {
	/// <summary>
	/// 未知权限
	/// </summary>
	Unknown,

	/// <summary>
	/// 仅限查询部分设备
	/// </summary>
	Limited,

	/// <summary>
	/// 可查询全部设备
	/// </summary>
	Full
}