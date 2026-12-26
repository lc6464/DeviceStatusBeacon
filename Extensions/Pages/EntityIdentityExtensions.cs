using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Rendering;

namespace DeviceStatusBeacon.Extensions.Pages;

/// <summary>
/// 为 Razor Pages 提供用户和设备标识的生成方法
/// </summary>
internal static class EntityIdentityExtensions {
	/// <summary>
	/// 用户摘要的页面展示扩展方法组
	/// </summary>
	/// <param name="user">用户摘要</param>
	extension(AccessUserSummary user) {
		/// <summary>
		/// 生成用户标识元素
		/// </summary>
		/// <param name="url">用于生成用户设置页链接的 URL 帮助器，省略时用户名显示为纯文本</param>
		/// <param name="includeId">是否显示用户 ID</param>
		/// <returns>包含用户名和可选显示名称的标识元素</returns>
		public TagBuilder ToIdentityElement(IUrlHelper? url = null, bool includeId = false)
			=> Create(
				user.UserName,
				user.DisplayName,
				includeId ? user.UserId : null,
				url?.Page("/Admin/Users/Settings", new { userName = user.UserName }));
	}

	/// <summary>
	/// 设备摘要的页面展示扩展方法组
	/// </summary>
	/// <param name="device">设备摘要</param>
	extension(DeviceSummary device) {
		/// <summary>
		/// 生成设备标识元素
		/// </summary>
		/// <param name="url">用于生成设备详情页链接的 URL 帮助器，省略时设备名称显示为纯文本</param>
		/// <param name="includeId">是否显示设备 ID</param>
		/// <returns>包含设备名称和可选显示名称的标识元素</returns>
		public TagBuilder ToIdentityElement(IUrlHelper? url = null, bool includeId = false)
			=> Create(
				device.DeviceName,
				device.DisplayName,
				includeId ? device.DeviceId : null,
				url?.Page("/Devices/Details", new { deviceName = device.DeviceName }));
	}

	/// <summary>
	/// 构建用户或设备的标识元素
	/// </summary>
	/// <param name="name">用户名或设备名称</param>
	/// <param name="displayName">显示名称</param>
	/// <param name="id">详情中展示的实体 ID</param>
	/// <param name="href">名称的链接地址</param>
	/// <returns>供列表或详情页面展示的标识元素</returns>
	private static TagBuilder Create(string name, string? displayName, Guid? id, string? href) {
		TagBuilder identity = new("div");
		identity.AddCssClass("entity-identity");

		// 在详情布局中将实体 ID 放在名称上方
		if (id is Guid entityId) {
			identity.AddCssClass("entity-identity--detail");
			TagBuilder code = new("code");
			code.InnerHtml.Append(entityId.ToString());
			identity.InnerHtml.AppendHtml(code);
		}

		// 将已设置的显示名称放在原始名称之前
		if (displayName is not null) {
			TagBuilder display = new("strong");
			display.InnerHtml.Append(displayName);
			identity.InnerHtml.AppendHtml(display);
		}

		// 为原始名称添加链接，未提供地址时显示纯文本
		TagBuilder nameElement = new(href is null ? "span" : "a");
		if (href is not null) {
			nameElement.AddCssClass("entity-link");
			nameElement.Attributes["href"] = href;
		}
		nameElement.InnerHtml.Append(name);
		identity.InnerHtml.AppendHtml(nameElement);
		return identity;
	}
}