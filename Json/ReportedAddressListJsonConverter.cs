using System.Net;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace DeviceStatusBeacon.Json;

/// <summary>
/// 将 JSON 地址数组与在线日志上报地址列表互相转换。
/// </summary>
internal sealed class ReportedAddressListJsonConverter : JsonConverter<ReportedAddressList> {
	private const string InvalidAddressMessage = "上报地址列表中存在格式无效的地址，请提供有效的 IPv4 或 IPv6 地址。";

	/// <inheritdoc/>
	public override ReportedAddressList Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) {
		if (reader.TokenType != JsonTokenType.StartArray) {
			throw new JsonException("上报地址必须是数组。");
		}

		List<IPAddress> addresses = [];
		string? errorMessage = null;
		while (reader.Read()) {
			if (reader.TokenType == JsonTokenType.EndArray) {
				return ReportedAddressList.Create(addresses, errorMessage);
			}

			// 记录首个错误后仍需读完当前数组，避免影响后续字段的反序列化
			if (errorMessage is not null) {
				reader.Skip();
				continue;
			}

			if (reader.TokenType == JsonTokenType.Null) {
				errorMessage = InvalidAddressMessage;
			} else if (reader.TokenType != JsonTokenType.String) {
				throw new JsonException("IP 地址必须是字符串。");
			} else if (reader.HasValueSequence || reader.ValueIsEscaped) {
				// 跨缓冲区或含转义字符时，先取得完整的字符串内容
				if (!IPAddress.TryParse(reader.GetString(), out var address)) {
					errorMessage = InvalidAddressMessage;
				} else {
					addresses.Add(address);
				}
			} else {
				if (!IPAddress.TryParse(reader.ValueSpan, out var address)) {
					errorMessage = InvalidAddressMessage;
				} else {
					addresses.Add(address);
				}
			}
		}

		throw new JsonException("上报地址数组格式无效。");
	}

	/// <inheritdoc/>
	public override void Write(Utf8JsonWriter writer, ReportedAddressList value, JsonSerializerOptions options) =>
		JsonSerializer.Serialize(writer, value.Value, options);
}
