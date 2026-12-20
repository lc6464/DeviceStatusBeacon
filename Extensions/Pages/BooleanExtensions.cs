namespace DeviceStatusBeacon.Extensions.Pages;

/// <summary>
/// 为 Razor Pages 提供布尔值格式化扩展方法
/// </summary>
internal static class BooleanExtensions {
	/// <summary>
	/// 布尔值的文本格式化扩展方法组
	/// </summary>
	/// <param name="value">要格式化的布尔值</param>
	extension(bool value) {
		/// <summary>
		/// 将布尔值转换为小写字符串
		/// </summary>
		/// <returns>字符串 <c>true</c> 或 <c>false</c></returns>
		public string ToLowerString() => value ? "true" : "false";
	}
}