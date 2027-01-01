using System.ComponentModel.DataAnnotations;
using System.Text.Json;

namespace DeviceStatusBeacon.Services.Contracts;

/// <summary>
/// 智能分析对话请求
/// </summary>
/// <param name="UseSavedProvider">是否使用当前账号保存的模型配置</param>
/// <param name="Provider">本轮使用的模型配置</param>
/// <param name="History">此前完整轮次的模型消息</param>
/// <param name="Text">本轮用户输入的原文</param>
public sealed record AgentChatRequest(
	bool UseSavedProvider,
	AgentProviderSettings? Provider,
	IReadOnlyList<JsonElement> History,
	string Text
);

/// <summary>
/// 模型服务配置
/// </summary>
/// <param name="Endpoint">模型服务基地址或完整的对话接口地址</param>
/// <param name="Model">模型名称</param>
/// <param name="ApiKey">模型服务密钥</param>
public sealed record AgentProviderSettings(
	[property: Required(ErrorMessage = "接口地址不能为空。")]
	[property: StringLength(AgentProviderSettings.MaxEndpointLength, ErrorMessage = "接口地址长度不能超过 {1} 个字符。")]
	string Endpoint,
	[property: Required(ErrorMessage = "模型名称不能为空。")]
	[property: StringLength(AgentProviderSettings.MaxModelLength, ErrorMessage = "模型名称长度不能超过 {1} 个字符。")]
	string Model,
	[property: Required(ErrorMessage = "API Key 不能为空。")]
	[property: StringLength(AgentProviderSettings.MaxApiKeyLength, ErrorMessage = "API Key 长度不能超过 {1} 个字符。")]
	string ApiKey
) : IValidatableObject {
	/// <summary>
	/// 接口地址的字符数上限
	/// </summary>
	internal const int MaxEndpointLength = 2048;

	/// <summary>
	/// 模型名称的字符数上限
	/// </summary>
	internal const int MaxModelLength = 256;

	/// <summary>
	/// API Key 的字符数上限
	/// </summary>
	internal const int MaxApiKeyLength = 512;

	/// <summary>
	/// 校验时解析的模型服务接口地址
	/// </summary>
	/// <remarks>枚举 <see cref="Validate"/> 的校验结果时才会解析地址，请在模型校验通过后访问</remarks>
	internal Uri EndpointUri {
		get => field ?? throw new InvalidOperationException($"EndpointUri 尚未初始化，请通过 {nameof(Validate)} 完成校验后再访问。");
		private set;
	}

	/// <inheritdoc/>
	public IEnumerable<ValidationResult> Validate(ValidationContext validationContext) {
		if (!Uri.TryCreate(Endpoint, UriKind.Absolute, out var uri)
			|| uri.Scheme is not ("http" or "https") || uri.UserInfo.Length > 0 || uri.Fragment.Length > 0) {
			yield return new("接口地址必须是有效的 HTTP 或 HTTPS 地址，且不能包含用户名、密码或 # 片段。", [nameof(Endpoint)]);
		} else {
			EndpointUri = uri;
		}

		if (ApiKey.Trim().Any(character => character is < ' ' or > '~')) {
			yield return new("API Key 只能包含可打印的 ASCII 字符。", [nameof(ApiKey)]);
		}
	}
}

/// <summary>
/// 当前账号保存的模型配置信息
/// </summary>
/// <param name="Endpoint">模型服务接口地址</param>
/// <param name="Model">模型名称</param>
public sealed record AgentProviderInfo(string Endpoint, string Model);

/// <summary>
/// 智能分析对话结果
/// </summary>
/// <param name="Messages">从本轮用户消息到最终回答的完整模型消息</param>
/// <param name="ReceivedAt">服务端接收问题的时间</param>
/// <param name="CompletedAt">服务端完成回答的时间</param>
/// <param name="Model">本轮实际请求的模型名称</param>
public sealed record AgentChatResult(
	IReadOnlyList<JsonElement> Messages,
	DateTimeOffset ReceivedAt,
	DateTimeOffset CompletedAt,
	string Model
);