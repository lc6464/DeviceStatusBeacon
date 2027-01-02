using System.Globalization;
using System.Text;

namespace DeviceStatusBeacon.Api;

/// <summary>
/// 设备和日志列表的 CSV 文件响应
/// </summary>
internal static class ApiCsvResults {
	/// <summary>
	/// CSV 文件中的 UTC 日期时间格式
	/// </summary>
	private const string DateTimeFormat = "yyyy-MM-dd HH:mm:ss";

	/// <summary>
	/// 创建设备列表的 CSV 文件响应
	/// </summary>
	/// <param name="devices">按列表顺序排列的设备</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>设备列表 CSV 文件响应</returns>
	public static async Task<IResult> FromDevicesAsync(IAsyncEnumerable<DeviceSummary> devices, CancellationToken cancellationToken) {
		MemoryStream stream = new();

		// 使用带作用域的 using 语句确保 StreamWriter 在写入完成后刷新并释放
		using (var writer = stream.CreateCsvWriter(
			"设备名称", "显示名称", "状态", "最近上报时间（UTC）", "最近地址", "来源地址")) {
			// 每台设备写入一行，最近一次上报的全部地址合并到同一列
			await foreach (var device in devices.WithCancellation(cancellationToken)) {
				writer.WriteRow(
					device.DeviceName,
					device.DisplayName,
					device.Enabled ? "启用" : "停用",
					device.LatestLogTime?.ToString(DateTimeFormat, CultureInfo.InvariantCulture),
					device.LatestReportedAddresses is null ? null : string.Join(", ", device.LatestReportedAddresses),
					device.LatestReporterRemoteAddress?.ToString());
			}
		}

		// 将已写入的流定位到开头，交由框架发送并释放
		stream.Position = 0;
		return Results.File(stream, "text/csv; charset=utf-8", "devices.csv");
	}

	/// <summary>
	/// 创建日志列表的 CSV 文件响应
	/// </summary>
	/// <param name="logs">按列表顺序排列的日志</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>日志列表 CSV 文件响应</returns>
	public static async Task<IResult> FromLogsAsync(IAsyncEnumerable<OnlineLogData> logs, CancellationToken cancellationToken) {
		MemoryStream stream = new();

		// 使用带作用域的 using 语句确保 StreamWriter 在写入完成后刷新并释放
		using (var writer = stream.CreateCsvWriter(
			"日志 ID", "设备名称", "设备显示名称", "上报时间（UTC）", "上报地址", "来源地址", "消息", "提交来源", "代提交用户名", "代提交用户显示名称")) {
			// 每条日志写入一行，提交来源与代提交用户信息分列记录
			await foreach (var log in logs.WithCancellation(cancellationToken)) {
				// 根据提交者类型确定提交来源和代提交用户名
				var (submitterKindText, submittedByUserName) = log.SubmitterKindValue switch {
					PrincipalKind.Device => ("设备自身", null),
					PrincipalKind.User => ("用户代提交", log.SubmittedByUserName ?? "<代提交用户已被删除>"),
					PrincipalKind.ApiCredential => ("API 凭据代提交", log.SubmittedByUserName ?? "<凭据关联用户已被删除>"),
					_ => ("未知", log.SubmittedByUserName)
				};

				writer.WriteRow(
					log.OnlineLogId.ToString(CultureInfo.InvariantCulture),
					log.DeviceName,
					log.DeviceDisplayName,
					log.LogTime.ToString(DateTimeFormat, CultureInfo.InvariantCulture),
					string.Join(", ", log.ReportedAddresses),
					log.ReporterRemoteAddress?.ToString(),
					log.Message,
					submitterKindText,
					submittedByUserName,
					log.SubmittedByUserDisplayName);
			}
		}

		// 将已写入的流定位到开头，交由框架发送并释放
		stream.Position = 0;
		return Results.File(stream, "text/csv; charset=utf-8", "logs.csv");
	}

	/// <summary>
	/// 为 <see cref="Stream"/> 提供 CSV 写入器创建相关的扩展方法组
	/// </summary>
	/// <param name="stream">文件输出流</param>
	extension(Stream stream) {
		/// <summary>
		/// 创建 CSV 写入器并写入表头
		/// </summary>
		/// <param name="headers">按列排列的表头</param>
		/// <returns>由调用方释放的 CSV 写入器</returns>
		private StreamWriter CreateCsvWriter(params ReadOnlySpan<string> headers) {
			// 此处使用 UTF-8 编码并保留 BOM，避免 Excel 等应用程序误识别编码
			// 释放写入器后保持输出流打开，供框架读取文件内容
			StreamWriter writer = new(stream, Encoding.UTF8, leaveOpen: true);
			writer.WriteRow(headers);
			return writer;
		}
	}

	/// <summary>
	/// 为 <see cref="TextWriter"/> 提供 CSV 写入相关的扩展方法组
	/// </summary>
	/// <param name="writer">文件写入器</param>
	extension(TextWriter writer) {
		/// <summary>
		/// 写入一行 CSV 数据
		/// </summary>
		/// <param name="fields">按列排列的字段</param>
		private void WriteRow(params ReadOnlySpan<string?> fields) {
			for (var index = 0; index < fields.Length; index++) {
				if (index > 0) {
					writer.Write(',');
				}

				// 用双引号包围整个字段，保留字段内的逗号和换行
				var value = fields[index];
				writer.Write('"');

				// 为可能被电子表格识别为公式的内容添加文本前缀
				var text = value.AsSpan().TrimStart();
				if (!text.IsEmpty && "=+-@＝＋－＠".Contains(text[0])) {
					writer.Write('\'');
				}

				// 将字段内的双引号转义为两个连续的双引号
				writer.Write(value?.Replace("\"", "\"\""));
				writer.Write('"');
			}
			writer.Write("\r\n");
		}
	}
}