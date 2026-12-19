using System.ComponentModel.DataAnnotations;

namespace DeviceStatusBeacon.Services.Contracts;

/// <summary>
/// 用户创建请求
/// </summary>
public sealed class CreateUserCommand : IValidatableObject {
	/// <summary>
	/// 用户名
	/// </summary>
	[Required(ErrorMessage = "用户名不能为空。")]
	public required string UserName { get; init; }

	/// <summary>
	/// 用户初始密码
	/// </summary>
	[Required(ErrorMessage = "用户初始密码不能为空。")]
	public required string Password { get; init; }

	/// <summary>
	/// 用户角色
	/// </summary>
	/// <remarks>调用方应只传入 <see cref="PrincipalRole"/> 中已定义的角色值。</remarks>
	[Required(ErrorMessage = "用户角色不能为空。")]
	public required PrincipalRole Role { get; init; }

	/// <summary>
	/// 用户显示名称
	/// </summary>
	public string? DisplayName { get; init; }

	/// <summary>
	/// 用户初始授权的全部设备 ID
	/// </summary>
	/// <remarks>
	/// 未指定或传入 <see langword="null"/> 时初始授权集合为空。
	/// 角色高于 <see cref="PrincipalRole.LimitedQuery"/> 的用户保留预设授权，降级为有限查询角色后生效。
	/// </remarks>
	[NoEmptyGuids(ErrorMessage = "用户授权设备列表不能包含空 GUID。")]
	public IReadOnlyCollection<Guid>? AuthorizedDeviceIds { get; init; }

	/// <inheritdoc/>
	public IEnumerable<ValidationResult> Validate(ValidationContext validationContext) =>
		CommandValidation.ValidateOptionalDisplayName(DisplayName, nameof(DisplayName), "用户显示名称");
}

/// <summary>
/// 用户重命名请求。
/// </summary>
public sealed class RenameUserCommand {
	/// <summary>
	/// 新用户名。
	/// </summary>
	[Required(ErrorMessage = "新用户名不能为空。")]
	public required string NewUserName { get; init; }
}

/// <summary>
/// 用户显示名称更新请求。
/// </summary>
public sealed class SetUserDisplayNameCommand : IValidatableObject {
	/// <summary>
	/// 新显示名称。
	/// </summary>
	/// <remarks>设为 null 表示清空显示名称。</remarks>
	public required string? DisplayName { get; init; }

	/// <inheritdoc/>
	public IEnumerable<ValidationResult> Validate(ValidationContext validationContext) =>
		CommandValidation.ValidateOptionalDisplayName(DisplayName, nameof(DisplayName), "用户显示名称");
}

/// <summary>
/// 用户密码重置请求。
/// </summary>
public sealed class ResetUserPasswordCommand {
	/// <summary>
	/// 新密码。
	/// </summary>
	[Required(ErrorMessage = "新密码不能为空。")]
	public required string NewPassword { get; init; }
}

/// <summary>
/// 用户角色更新请求。
/// </summary>
public sealed class SetUserRoleCommand {
	/// <summary>
	/// 新角色。
	/// </summary>
	/// <remarks>调用方应只传入 <see cref="PrincipalRole"/> 中已定义的角色值。</remarks>
	[Required(ErrorMessage = "用户角色不能为空。")]
	public required PrincipalRole Role { get; init; }
}

/// <summary>
/// 用户授权设备更新请求
/// </summary>
public sealed class SetUserAuthorizedDevicesCommand {
	/// <summary>
	/// 开始编辑时用户已授权的全部设备 ID
	/// </summary>
	/// <remarks>当前授权与目标集合一致时视为保存成功，否则原始集合必须与当前授权一致。</remarks>
	[Required(ErrorMessage = "原始授权设备列表不能为空。")]
	[NoEmptyGuids(ErrorMessage = "原始授权设备列表不能包含空 GUID。")]
	public required IReadOnlyCollection<Guid> OriginalAuthorizedDeviceIds { get; init; }

	/// <summary>
	/// 保存后用户授权的全部设备 ID
	/// </summary>
	/// <remarks>
	/// 传入空集合表示清空授权。
	/// 角色高于 <see cref="PrincipalRole.LimitedQuery"/> 的用户保留预设授权，降级为有限查询角色后生效。
	/// </remarks>
	[Required(ErrorMessage = "用户授权设备列表不能为空。")]
	[NoEmptyGuids(ErrorMessage = "用户授权设备列表不能包含空 GUID。")]
	public required IReadOnlyCollection<Guid> AuthorizedDeviceIds { get; init; }
}

/// <summary>
/// API 凭据创建请求
/// </summary>
public sealed class CreateApiCredentialCommand : IValidatableObject {
	/// <summary>
	/// API 凭据角色
	/// </summary>
	/// <remarks>调用方应只传入 <see cref="PrincipalRole"/> 中已定义的角色值。</remarks>
	[Required(ErrorMessage = "API 凭据角色不能为空。")]
	public required PrincipalRole Role { get; init; }

	/// <summary>
	/// API 凭据显示名称
	/// </summary>
	[Required(ErrorMessage = "API 凭据显示名称不能为空。")]
	public required string DisplayName { get; init; }

	/// <summary>
	/// API 凭据初始授权的全部设备 ID
	/// </summary>
	/// <remarks>
	/// 未指定或传入 <see langword="null"/> 时初始授权集合为空。
	/// 角色高于 <see cref="PrincipalRole.LimitedQuery"/> 的 API 凭据保留预设授权，降级为有限查询角色后生效。
	/// </remarks>
	[NoEmptyGuids(ErrorMessage = "API 凭据授权设备列表不能包含空 GUID。")]
	public IReadOnlyCollection<Guid>? AuthorizedDeviceIds { get; init; }

	/// <inheritdoc/>
	public IEnumerable<ValidationResult> Validate(ValidationContext validationContext) =>
		CommandValidation.ValidateRequiredDisplayName(DisplayName, nameof(DisplayName), "API 凭据显示名称");
}

/// <summary>
/// API 凭据显示名称更新请求。
/// </summary>
public sealed class SetApiCredentialDisplayNameCommand : IValidatableObject {
	/// <summary>
	/// 新显示名称。
	/// </summary>
	[Required(ErrorMessage = "API 凭据显示名称不能为空。")]
	public required string DisplayName { get; init; }

	/// <inheritdoc/>
	public IEnumerable<ValidationResult> Validate(ValidationContext validationContext) =>
		CommandValidation.ValidateRequiredDisplayName(DisplayName, nameof(DisplayName), "API 凭据显示名称");
}

/// <summary>
/// API 凭据启用状态更新请求。
/// </summary>
public sealed class SetApiCredentialEnabledCommand {
	/// <summary>
	/// 是否启用 API 凭据。
	/// </summary>
	[Required(ErrorMessage = "API 凭据启用状态不能为空。")]
	public required bool Enabled { get; init; }
}

/// <summary>
/// API 凭据角色更新请求。
/// </summary>
public sealed class SetApiCredentialRoleCommand {
	/// <summary>
	/// 新角色。
	/// </summary>
	/// <remarks>调用方应只传入 <see cref="PrincipalRole"/> 中已定义的角色值。</remarks>
	[Required(ErrorMessage = "API 凭据角色不能为空。")]
	public required PrincipalRole Role { get; init; }
}

/// <summary>
/// API 凭据授权设备更新请求
/// </summary>
public sealed class SetApiCredentialAuthorizedDevicesCommand {
	/// <summary>
	/// 保存后 API 凭据授权的全部设备 ID
	/// </summary>
	/// <remarks>
	/// 传入空集合表示清空授权。
	/// 角色高于 <see cref="PrincipalRole.LimitedQuery"/> 的 API 凭据保留预设授权，降级为有限查询角色后生效。
	/// </remarks>
	[Required(ErrorMessage = "API 凭据授权设备列表不能为空。")]
	[NoEmptyGuids(ErrorMessage = "API 凭据授权设备列表不能包含空 GUID。")]
	public required IReadOnlyCollection<Guid> AuthorizedDeviceIds { get; init; }
}

/// <summary>
/// 设备授权用户更新请求
/// </summary>
public sealed class SetDeviceAuthorizedUsersCommand {
	/// <summary>
	/// 开始编辑时设备已授权的全部用户 ID
	/// </summary>
	/// <remarks>当前授权与目标集合一致时视为保存成功，否则原始集合必须与当前授权一致。</remarks>
	[Required(ErrorMessage = "原始授权用户列表不能为空。")]
	[NoEmptyGuids(ErrorMessage = "原始授权用户列表不能包含空 GUID。")]
	public required IReadOnlyCollection<Guid> OriginalAuthorizedUserIds { get; init; }

	/// <summary>
	/// 保存后设备授权的全部用户 ID
	/// </summary>
	/// <remarks>
	/// 传入空集合表示清空授权。
	/// 角色高于 <see cref="PrincipalRole.LimitedQuery"/> 的用户保留预设授权，降级为有限查询角色后生效。
	/// </remarks>
	[Required(ErrorMessage = "设备授权用户列表不能为空。")]
	[NoEmptyGuids(ErrorMessage = "设备授权用户列表不能包含空 GUID。")]
	public required IReadOnlyCollection<Guid> AuthorizedUserIds { get; init; }
}

/// <summary>
/// 用户创建结果。
/// </summary>
/// <param name="UserId">新用户 ID</param>
/// <param name="UserName">用户名</param>
/// <param name="DisplayName">用户显示名称</param>
/// <param name="Role">用户角色</param>
public sealed record CreateUserCommandResult(
	Guid UserId,
	string UserName,
	string? DisplayName,
	PrincipalRole Role
);

/// <summary>
/// API 凭据创建结果。
/// </summary>
/// <param name="ApiCredentialId">新 API 凭据 ID</param>
/// <param name="SecretKey">API 凭据的操作密钥，只在创建结果中返回一次</param>
public sealed record CreateApiCredentialCommandResult(
	Guid ApiCredentialId,
	string SecretKey
);

/// <summary>
/// API 凭据密钥重置结果。
/// </summary>
/// <param name="SecretKey">API 凭据的新操作密钥，只在重置结果中返回一次</param>
public sealed record ResetApiCredentialSecretKeyCommandResult(
	string SecretKey
);