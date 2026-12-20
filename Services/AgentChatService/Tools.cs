using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using DeviceStatusBeacon.Json;

namespace DeviceStatusBeacon.Services;

public sealed partial class AgentChatService {
	/// <summary>
	/// 工具参数与结果的 JSON 配置
	/// </summary>
	private static readonly JsonSerializerOptions ToolJsonOptions = new(JsonSerializerDefaults.Web) {
		// 拒绝当前工具未定义的参数，防止静默忽略模型指定的筛选条件
		UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
		// 保留工具正文中的中文字符，外层消息仍由 JSON 序列化器负责转义
		Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
		Converters = { new IPAddressJsonConverter() }
	};

	/// <summary>
	/// 工具调用结果
	/// </summary>
	/// <param name="Success">是否查询成功</param>
	/// <param name="Summary">页面展示的查询摘要</param>
	/// <param name="Content">返回给模型的结果 JSON</param>
	private sealed record ToolResult(bool Success, string Summary, string Content);

	/// <summary>
	/// 执行当前登录主体可用的只读查询
	/// </summary>
	/// <param name="session">设备状态查询会话</param>
	/// <param name="call">模型发起的工具调用</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>查询结果或可供模型修正参数的错误信息</returns>
	private async Task<ToolResult> ExecuteToolAsync(DeviceStatusQuerySession session, ToolCall call, CancellationToken cancellationToken) {
		Task<ToolResult> query;
		try {
			// 按当前工具的参数类型读取输入并启动查询
			query = call.Name switch {
				GetSystemOverviewArguments.Name =>
					GetOverviewAsync(session, ReadArguments<GetSystemOverviewArguments>(call), cancellationToken),
				ListDevicesArguments.Name =>
					GetDevicesAsync(session, ReadArguments<ListDevicesArguments>(call), cancellationToken),
				GetDeviceDetailsArguments.Name =>
					GetDeviceDetailsAsync(session, ReadArguments<GetDeviceDetailsArguments>(call), cancellationToken),
				GetDeviceLogsArguments.Name =>
					GetDeviceLogsAsync(session, ReadArguments<GetDeviceLogsArguments>(call), cancellationToken),
				GetLogDetailsArguments.Name =>
					GetLogDetailsAsync(session, ReadArguments<GetLogDetailsArguments>(call), cancellationToken),
				_ => Task.FromResult(ToolError("未提供此工具，请使用已定义的查询工具。"))
			};
		} catch (JsonException) {
			return ToolError("工具参数格式无效，请核对参数名称、类型和日期格式。");
		}

		// 单独等待查询结果，避免将结果序列化异常误报为参数错误
		try {
			return await query;
		} catch (DeviceStatusQueryException e) {
			return ToolError(e.Message);
		} catch (Exception e) {
			logger.LogError(e, "执行工具 {ToolName} 时发生异常", call.Name);
			return ToolError("执行查询时发生内部错误，请稍后重试。");
		}
	}

	/// <summary>
	/// 读取指定工具的查询参数
	/// </summary>
	/// <typeparam name="T">工具参数类型</typeparam>
	/// <param name="call">模型发起的工具调用</param>
	/// <returns>当前工具的查询参数</returns>
	private static T ReadArguments<T>(ToolCall call) where T : class =>
		JsonSerializer.Deserialize<T>(call.Arguments, ToolJsonOptions) ?? throw new JsonException();

	/// <summary>
	/// 构造带生成时间的成功结果
	/// </summary>
	/// <param name="data">查询数据</param>
	/// <param name="summary">查询摘要</param>
	/// <returns>工具调用结果</returns>
	private static ToolResult ToolSuccess(object data, string summary) =>
		new(true, summary, JsonSerializer.Serialize(new { generatedAt = DateTimeOffset.UtcNow, data }, ToolJsonOptions));

	/// <summary>
	/// 构造带生成时间的错误结果
	/// </summary>
	/// <param name="message">错误信息</param>
	/// <returns>工具调用结果</returns>
	private static ToolResult ToolError(string message) =>
		new(false, message, JsonSerializer.Serialize(new { generatedAt = DateTimeOffset.UtcNow, error = message }, ToolJsonOptions));

	/// <summary>
	/// 投影模型可见的设备摘要
	/// </summary>
	/// <param name="device">设备摘要</param>
	/// <returns>模型可见的设备数据</returns>
	private static object GetDeviceSummary(DeviceSummary device) =>
		new {
			device.DeviceName,
			device.DisplayName,
			device.Enabled,
			device.LatestLogTime,
			device.LatestReportedAddresses,
			device.LatestReporterRemoteAddress
		};

	/// <summary>
	/// 投影日志列表中的上报信息
	/// </summary>
	/// <param name="log">日志摘要</param>
	/// <returns>模型可见的日志数据</returns>
	private static object GetLogSummary(OnlineLogSummary log) =>
		new {
			OnlineLogId = log.OnlineLogId.ToString(CultureInfo.InvariantCulture),
			log.LogTime,
			log.ReportedAddresses,
			log.ReporterRemoteAddress,
			log.SubmittedByUserName,
			log.SubmittedByUserDisplayName,
			log.Message
		};
}