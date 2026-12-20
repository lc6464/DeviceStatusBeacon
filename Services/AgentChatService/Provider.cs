using System.Net.Http.Headers;
using System.Text.Json;

namespace DeviceStatusBeacon.Services;

public sealed partial class AgentChatService {
	/// <summary>
	/// 本轮对话使用的模型配置
	/// </summary>
	/// <param name="Endpoint">Chat Completions 接口地址</param>
	/// <param name="Model">模型名称</param>
	/// <param name="Authorization">模型请求的授权头</param>
	private sealed record ValidatedProvider(Uri Endpoint, string Model, AuthenticationHeaderValue Authorization);

	/// <summary>
	/// 校验并规范化本轮模型配置
	/// </summary>
	/// <param name="provider">用户提供的模型配置</param>
	/// <returns>可直接用于模型请求的配置</returns>
	private static ValidatedProvider ValidateProvider(AgentProviderSettings? provider) {
		var apiKey = provider?.ApiKey?.Trim();
		if (string.IsNullOrWhiteSpace(provider?.Model) || string.IsNullOrEmpty(apiKey)
			|| apiKey.Any(character => character is < ' ' or > '~')) {
			throw new AgentChatException(StatusCodes.Status422UnprocessableEntity, "请提供有效的模型名称和 API Key。");
		}
		if (!Uri.TryCreate(provider.Endpoint, UriKind.Absolute, out var uri)
			|| uri.Scheme is not ("http" or "https") || uri.UserInfo.Length > 0 || uri.Fragment.Length > 0) {
			throw new AgentChatException(StatusCodes.Status422UnprocessableEntity, "请填写有效的 HTTP 或 HTTPS 模型接口地址。");
		}

		// 只补全接口路径，保留基地址中的端口、子目录和查询参数
		var path = uri.AbsolutePath.TrimEnd('/');
		if (!path.EndsWith("/chat/completions", StringComparison.OrdinalIgnoreCase)) {
			path += "/chat/completions";
		}

		var endpoint = new UriBuilder(uri) { Path = path }.Uri;
		return new(endpoint, provider.Model.Trim(), new("Bearer", apiKey));
	}

	/// <summary>
	/// 请求模型生成下一条助手消息
	/// </summary>
	/// <param name="provider">模型配置</param>
	/// <param name="messages">当前上下文</param>
	/// <param name="final">是否只允许生成最终回答</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>保留模型扩展字段的助手消息</returns>
	private async Task<JsonElement> CompleteAsync(
		ValidatedProvider provider,
		IReadOnlyList<JsonElement> messages,
		bool final,
		CancellationToken cancellationToken) {

		// 构造大模型 API 请求并设置授权头
		using HttpRequestMessage request = new(HttpMethod.Post, provider.Endpoint) {
			Content = JsonContent.Create(new {
				model = provider.Model,
				messages,
				tools = Tools,
				tool_choice = final ? "none" : "auto",
				stream = false
			})
		};
		request.Headers.Authorization = provider.Authorization;

		// 在客户端的超时及缓冲区限制内读取完整响应，不向页面转发上游错误正文
		using var response = await httpClient.SendAsync(request, cancellationToken);
		if (!response.IsSuccessStatusCode) {
			var status = (int)response.StatusCode;
			throw new AgentChatException(StatusCodes.Status502BadGateway, status switch {
				300 or 301 or 302 or 303 or 307 or 308 => "模型接口返回重定向，请填写跳转后的最终地址。",
				401 or 403 => "模型服务拒绝访问，请检查 API Key、账户余额和模型权限。",
				429 => "模型服务已限流，请稍后重试或检查可用额度。",
				_ => $"模型服务请求失败（HTTP {status}）。"
			});
		}

#pragma warning disable IDE0079 // 请删除不必要的忽略
#pragma warning disable IDE0046 // 转换为条件表达式

		// 检查模型响应中是否包含候选回答
		var result = await response.Content.ReadFromJsonAsync<JsonElement>(cancellationToken);
		if (result.ValueKind != JsonValueKind.Object
			|| !result.TryGetProperty("choices", out var choices)
			|| choices.ValueKind != JsonValueKind.Array
			|| choices.GetArrayLength() == 0) {
			throw new AgentChatException(StatusCodes.Status502BadGateway, "模型响应缺少有效的助手消息。");
		}

		// 只读取首个候选回答中的助手消息
		var choice = choices[0];
		if (choice.ValueKind != JsonValueKind.Object
			|| !choice.TryGetProperty("message", out var message)
			|| GetString(message, "role") != "assistant") {
			throw new AgentChatException(StatusCodes.Status502BadGateway, "模型响应缺少有效的助手消息。");
		}

		// 拒绝被截断或过滤的回答，防止将不完整的消息保存到对话历史
		if (GetString(choice, "finish_reason") is "length" or "content_filter") {
			throw new AgentChatException(StatusCodes.Status502BadGateway, "模型回答被截断或过滤，请调整问题后重试。");
		}

		return message;

#pragma warning restore IDE0046 // 转换为条件表达式
#pragma warning restore IDE0079 // 请删除不必要的忽略

	}
}