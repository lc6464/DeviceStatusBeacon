using System.Text.Json;

namespace DeviceStatusBeacon.Services;

public sealed partial class AgentChatService {
	/// <summary>
	/// 单次提问的字符数上限
	/// </summary>
	internal const int MaxQuestionCharacters = 2000;

	/// <summary>
	/// 页面保存的单个会话轮次上限
	/// </summary>
	/// <remarks>
	/// 服务端据此计算历史消息数上限，接收请求时按消息条数和字符数校验历史。
	/// </remarks>
	internal const int MaxConversationRounds = 20;

	/// <summary>
	/// 历史消息数量上限
	/// </summary>
	/// <remarks>
	/// 每轮包含用户问题和最终回答，每批工具调用另有一条助手消息及每次调用对应的工具结果
	/// </remarks>
	internal const int MaxHistoryMessages = MaxConversationRounds * (2 + (MaxToolBatches * (1 + MaxToolCallsPerBatch)));

	/// <summary>
	/// 历史消息的 JSON 字符数上限
	/// </summary>
	internal const int MaxHistoryCharacters = 2_000_000;

	/// <summary>
	/// 历史对话的校验状态
	/// </summary>
	private enum HistoryState {
		/// <summary>
		/// 等待用户发起新一轮对话
		/// </summary>
		AwaitingUser,

		/// <summary>
		/// 等待助手回答或发起工具调用
		/// </summary>
		AwaitingAssistant,

		/// <summary>
		/// 等待本批工具调用的结果
		/// </summary>
		AwaitingToolResults
	}

	/// <summary>
	/// 模型请求的工具调用
	/// </summary>
	/// <param name="Id">本批调用 ID</param>
	/// <param name="Name">工具名称</param>
	/// <param name="Arguments">工具参数 JSON</param>
	private sealed record ToolCall(string Id, string Name, string Arguments);

	/// <summary>
	/// 构造本轮初始消息列表
	/// </summary>
	/// <param name="request">对话请求</param>
	/// <param name="receivedAt">服务端接收问题的时间</param>
	/// <returns>系统指令、历史消息及本轮用户问题</returns>
	private static List<JsonElement> CreateMessages(AgentChatRequest request, DateTimeOffset receivedAt) {
		if (string.IsNullOrWhiteSpace(request.Text) || request.Text.Length > MaxQuestionCharacters) {
			throw new AgentChatException(StatusCodes.Status422UnprocessableEntity, $"请输入不超过 {MaxQuestionCharacters} 个字符的问题。");
		}
		if (request.History is null || request.History.Count > MaxHistoryMessages
			|| request.History.Sum(message => message.GetRawText().Length) > MaxHistoryCharacters) {
			throw new AgentChatException(StatusCodes.Status422UnprocessableEntity, "对话历史缺失或过长，请新建会话后重试。");
		}

		// 检查历史中的问答顺序及工具配对，不执行历史消息中记录的工具调用
		ValidateHistory(request.History);

		// 保持系统提示词与已完成的消息不变，仅为本轮新问题附加时间
		return [
			JsonSerializer.SerializeToElement(new { role = "system", content = SystemPrompt }),
			.. request.History,
			JsonSerializer.SerializeToElement(new { role = "user", content = $"当前系统时间（UTC）：{receivedAt:O}\n\n{request.Text}" })
		];
	}

	/// <summary>
	/// 校验历史对话的完整性
	/// </summary>
	/// <param name="history">此前完整轮次的模型消息</param>
	private static void ValidateHistory(IReadOnlyList<JsonElement> history) {
		var state = HistoryState.AwaitingUser;
		HashSet<string> pendingCallIds = [];

		foreach (var message in history) {
			var role = GetString(message, "role");
			var hasContent = !string.IsNullOrWhiteSpace(GetString(message, "content"));

			switch (state) {
				case HistoryState.AwaitingUser when role == "user" && hasContent:
					// 收到用户问题后开始新一轮对话
					state = HistoryState.AwaitingAssistant;
					continue;

				case HistoryState.AwaitingAssistant when role == "assistant":
					// 登记本批工具调用，即使助手同时返回了文本也要等待工具结果
					var calls = GetToolCalls(message, StatusCodes.Status422UnprocessableEntity);
					if (calls.Count > 0) {
						foreach (var call in calls) {
							pendingCallIds.Add(call.Id);
						}
						state = HistoryState.AwaitingToolResults;
						continue;
					}

					// 只有未发起工具调用的非空回答才能结束本轮对话
					if (!hasContent) {
						break;
					}
					state = HistoryState.AwaitingUser;
					continue;

				case HistoryState.AwaitingToolResults when role == "tool" && hasContent:
					// 按调用 ID 匹配并移除待处理项，允许结果乱序返回但不能重复
					var callId = GetString(message, "tool_call_id");
					if (callId is null || !pendingCallIds.Remove(callId)) {
						break;
					}

					// 收齐本批结果后等待助手继续调用工具或给出最终回答
					if (pendingCallIds.Count == 0) {
						state = HistoryState.AwaitingAssistant;
					}
					continue;

				default:
					break;
			}

			throw new AgentChatException(StatusCodes.Status422UnprocessableEntity, "历史消息顺序或内容无效。");
		}

		// 仅接受空历史或以最终回答结束的完整对话
		if (state != HistoryState.AwaitingUser) {
			throw new AgentChatException(StatusCodes.Status422UnprocessableEntity, "历史对话缺少最终回答。");
		}
	}

	/// <summary>
	/// 读取并校验一批工具调用
	/// </summary>
	/// <param name="message">模型消息</param>
	/// <param name="statusCode">消息无效时的错误状态码</param>
	/// <returns>按模型请求顺序排列的工具调用</returns>
	private static IReadOnlyList<ToolCall> GetToolCalls(JsonElement message, int statusCode = StatusCodes.Status502BadGateway) {
		if (!message.TryGetProperty("tool_calls", out var calls) || calls.ValueKind == JsonValueKind.Null) {
			return [];
		}
		if (calls.ValueKind != JsonValueKind.Array || calls.GetArrayLength() > MaxToolCallsPerBatch) {
			throw new AgentChatException(statusCode, "工具调用列表无效或单批调用次数超限。");
		}

		// 先检查整批调用，防止已执行部分查询后才发现无法关联结果
		List<ToolCall> batch = new(calls.GetArrayLength());
		foreach (var call in calls.EnumerateArray()) {
			var id = GetString(call, "id");
			if (string.IsNullOrWhiteSpace(id) || batch.Any(item => item.Id == id)
				|| GetString(call, "type") != "function" || !call.TryGetProperty("function", out var function)
				|| GetString(function, "name") is not { Length: > 0 } name
				|| GetString(function, "arguments") is not string arguments) {
				throw new AgentChatException(statusCode, "工具调用格式无效或调用 ID 重复。");
			}

			batch.Add(new(id, name, arguments));
		}

		return batch;
	}

	/// <summary>
	/// 读取模型消息中的字符串字段
	/// </summary>
	/// <param name="element">JSON 对象</param>
	/// <param name="name">字段名称</param>
	/// <returns>字符串值，字段缺失或类型不符时为 null</returns>
	private static string? GetString(JsonElement element, string name) =>
		element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var value)
			&& value.ValueKind == JsonValueKind.String ? value.GetString() : null;
}