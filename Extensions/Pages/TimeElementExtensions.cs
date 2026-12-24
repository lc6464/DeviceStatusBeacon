using System.Globalization;
using Microsoft.AspNetCore.Mvc.Rendering;

namespace DeviceStatusBeacon.Extensions.Pages;

/// <summary>
/// 为 Razor Pages 提供时间元素生成方法
/// </summary>
internal static class TimeElementExtensions {
	/// <summary>
	/// UTC 时间的页面展示扩展方法组
	/// </summary>
	/// <param name="utcTime">服务端提供的 UTC 时间</param>
	extension(DateTime utcTime) {
		/// <summary>
		/// 生成带有 UTC 回退文本的时间元素
		/// </summary>
		/// <returns>供浏览器按本地时区显示的时间元素</returns>
		public TagBuilder ToTimeElement() {
			TagBuilder time = new("time");
			time.Attributes["datetime"] = utcTime.ToString("O", CultureInfo.InvariantCulture);
			time.InnerHtml.Append(utcTime.ToString("yyyy-MM-dd HH:mm:ss 'UTC'", CultureInfo.InvariantCulture));
			return time;
		}
	}
}