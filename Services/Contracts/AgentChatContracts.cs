using System.Text.Json;

namespace DeviceStatusBeacon.Services.Contracts;

/// <summary>
/// 智能分析对话请求
/// </summary>
/// <param name="Provider">本轮使用的模型配置</param>
/// <param name="History">此前完整轮次的模型消息</param>
/// <param name="Text">本轮用户输入的原文</param>
public sealed record AgentChatRequest(
	AgentProviderSettings Provider,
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
	string Endpoint,
	string Model,
	string ApiKey
);

/// <summary>
/// 智能分析对话结果
/// </summary>
/// <param name="Messages">从本轮用户消息到最终回答的完整模型消息</param>
/// <param name="ReceivedAt">服务端接收问题的时间</param>
/// <param name="CompletedAt">服务端完成回答的时间</param>
public sealed record AgentChatResult(
	IReadOnlyList<JsonElement> Messages,
	DateTimeOffset ReceivedAt,
	DateTimeOffset CompletedAt
);