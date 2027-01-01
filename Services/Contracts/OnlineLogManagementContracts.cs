using System.ComponentModel.DataAnnotations;

namespace DeviceStatusBeacon.Services.Contracts;

/// <summary>
/// 在线日志创建请求。
/// </summary>
public sealed class CreateOnlineLogCommand : IValidatableObject {
	/// <summary>
	/// 本次上报的地址列表。
	/// </summary>
	[Required(ErrorMessage = "上报地址不能为空。")]
	public ReportedAddressList? ReportedAddresses { get; init; }

	/// <summary>
	/// 本次上报附带的附加消息。
	/// </summary>
	[StringLength(CommandValidation.OnlineLogMessageMaximumLength, ErrorMessage = "提交消息长度不能超过 {1} 个字符。")]
	public string? Message { get; init; }

	/// <inheritdoc/>
	public IEnumerable<ValidationResult> Validate(ValidationContext validationContext) {
		if (ReportedAddresses?.ErrorMessage is string errorMessage) {
			yield return new(errorMessage, [nameof(ReportedAddresses)]);
			yield break;
		}

		if (string.IsNullOrWhiteSpace(Message) && Message is not null) {
			yield return new("提交消息不能为空字符串或只包含空白字符。", [nameof(Message)]);
		}
	}
}

/// <summary>
/// 在线日志消息更新请求。
/// </summary>
public sealed class UpdateOnlineLogMessageCommand : IValidatableObject {
	/// <summary>
	/// 新的附加消息；传入 null 表示清空消息。
	/// </summary>
	[StringLength(CommandValidation.OnlineLogMessageMaximumLength, ErrorMessage = "提交消息长度不能超过 {1} 个字符。")]
	public string? Message { get; init; }

	/// <inheritdoc/>
	public IEnumerable<ValidationResult> Validate(ValidationContext validationContext) {
		if (string.IsNullOrWhiteSpace(Message) && Message is not null) {
			yield return new("提交消息不能为空字符串或只包含空白字符。", [nameof(Message)]);
		}
	}
}

/// <summary>
/// 在线日志创建结果。
/// </summary>
/// <param name="OnlineLogId">新日志 ID</param>
/// <param name="DeviceId">日志关联的目标设备 ID</param>
/// <param name="LogTime">最终写入数据库的日志时间</param>
public sealed record CreateOnlineLogCommandResult(
	long OnlineLogId,
	Guid DeviceId,
	DateTime LogTime
);