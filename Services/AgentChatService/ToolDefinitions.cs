using System.Text.Json;

namespace DeviceStatusBeacon.Services;

public sealed partial class AgentChatService {
	/// <summary>
	/// 模型可调用的只读查询工具定义
	/// </summary>
	private static readonly JsonElement Tools = JsonSerializer.SerializeToElement(new[] {
		GetSystemOverviewArguments.Definition,
		ListDevicesArguments.Definition,
		GetDeviceDetailsArguments.Definition,
		GetDeviceLogsArguments.Definition,
		GetLogDetailsArguments.Definition
	});

	/// <summary>
	/// 设备名称参数定义
	/// </summary>
	private static object DeviceNameParameter => new { type = "string", description = "准确的设备名称，不是显示名称" };

	/// <summary>
	/// 页码参数定义
	/// </summary>
	private static object PageNumberParameter => new { type = "integer", minimum = 1, description = "页码，默认第 1 页" };

	/// <summary>
	/// 系统概览查询参数
	/// </summary>
	private sealed record GetSystemOverviewArguments {
		/// <summary>
		/// 工具名称
		/// </summary>
		public const string Name = "get_system_overview";

		/// <summary>
		/// 模型可见的工具定义
		/// </summary>
		public static object Definition => CreateTool(Name, "获取可见设备、近期活跃设备及日志统计，附近期活动样本。");
	}

	/// <summary>
	/// 设备列表查询参数
	/// </summary>
	/// <param name="SearchTerm">设备筛选关键字</param>
	/// <param name="PageNumber">页码</param>
	/// <param name="PageSize">每页记录数</param>
	private sealed record ListDevicesArguments(string? SearchTerm, int? PageNumber, int? PageSize) {
		/// <summary>
		/// 工具名称
		/// </summary>
		public const string Name = "list_devices";

		/// <summary>
		/// 模型可见的工具定义
		/// </summary>
		public static object Definition => CreateTool(Name, "按名称或显示名称搜索设备，按最近上报时间降序分页。",
			(nameof(SearchTerm), new { type = "string", description = "设备关键字，省略时查询全部可见设备" }, Required: false),
			(nameof(PageNumber), PageNumberParameter, Required: false),
			(nameof(PageSize), new { type = "integer", minimum = 1, description = "每页设备数，默认 10" }, Required: false));
	}

	/// <summary>
	/// 设备详情查询参数
	/// </summary>
	/// <param name="DeviceName">设备名称</param>
	private sealed record GetDeviceDetailsArguments(string? DeviceName) {
		/// <summary>
		/// 工具名称
		/// </summary>
		public const string Name = "get_device_details";

		/// <summary>
		/// 模型可见的工具定义
		/// </summary>
		public static object Definition => CreateTool(Name, "查询指定设备的最新状态及最近 5 条日志。",
			(nameof(DeviceName), DeviceNameParameter, Required: true));
	}

	/// <summary>
	/// 设备日志查询参数
	/// </summary>
	/// <param name="DeviceName">设备名称</param>
	/// <param name="PageNumber">页码</param>
	/// <param name="PageSize">每页记录数</param>
	/// <param name="StartTime">起始时间（含）</param>
	/// <param name="EndTime">结束时间（不含）</param>
	private sealed record GetDeviceLogsArguments(
		string? DeviceName,
		int? PageNumber,
		int? PageSize,
		DateTimeOffset? StartTime,
		DateTimeOffset? EndTime
	) {
		/// <summary>
		/// 工具名称
		/// </summary>
		public const string Name = "get_device_logs";

		/// <summary>
		/// 模型可见的工具定义
		/// </summary>
		public static object Definition => CreateTool(Name, "分页查询指定设备的上报日志，按日志 ID 降序排列。",
			(nameof(DeviceName), DeviceNameParameter, Required: true),
			(nameof(PageNumber), PageNumberParameter, Required: false),
			(nameof(PageSize), new { type = "integer", minimum = 1, description = "每页日志数，默认 5" }, Required: false),
			(nameof(StartTime), new { type = "string", format = "date-time", description = "起始时间，包含该时刻，请使用带时区的 RFC 3339 格式" }, Required: false),
			(nameof(EndTime), new { type = "string", format = "date-time", description = "结束时间，不含该时刻，请使用带时区的 RFC 3339 格式" }, Required: false));
	}

	/// <summary>
	/// 日志详情查询参数
	/// </summary>
	/// <param name="OnlineLogId">日志 ID</param>
	private sealed record GetLogDetailsArguments(long? OnlineLogId) {
		/// <summary>
		/// 工具名称
		/// </summary>
		public const string Name = "get_log_details";

		/// <summary>
		/// 模型可见的工具定义
		/// </summary>
		public static object Definition => CreateTool(Name, "按日志 ID 获取单条日志详情。",
			(nameof(OnlineLogId), new { type = "string", description = "十进制日志 ID" }, Required: true));
	}

	/// <summary>
	/// 构造函数工具定义
	/// </summary>
	/// <param name="name">工具名称</param>
	/// <param name="description">工具用途</param>
	/// <param name="parameters">参数属性名、定义及必填标记</param>
	/// <returns>函数工具定义</returns>
	private static object CreateTool(string name, string description, params (string Name, object Schema, bool Required)[] parameters) {
		// 按 Web JSON 命名规则生成参数名和必填列表
		Dictionary<string, object> properties = [];
		List<string> required = [];
		foreach (var (Name, Schema, Required) in parameters) {
			var key = JsonNamingPolicy.CamelCase.ConvertName(Name);
			properties.Add(key, Schema);
			if (Required) {
				required.Add(key);
			}
		}

		return new {
			type = "function",
			function = new {
				name,
				description,
				parameters = new { type = "object", properties, required, additionalProperties = false }
			}
		};
	}
}