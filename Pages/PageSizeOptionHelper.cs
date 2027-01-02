using System.Collections.Immutable;

namespace DeviceStatusBeacon.Pages;

/// <summary>
/// 每页数量选项辅助方法
/// </summary>
internal static class PageSizeOptionHelper {
	/// <summary>
	/// 设备和用户列表的固定每页数量选项
	/// </summary>
	private static readonly ImmutableArray<int> DeviceAndUserOptions = [10, 20, 50];

	/// <summary>
	/// 日志列表的固定每页数量选项
	/// </summary>
	private static readonly ImmutableArray<int> LogOptions = [20, 50, 100];

	/// <summary>
	/// 为 <see cref="DeviceListData"/> 提供分页选项相关的扩展方法组
	/// </summary>
	/// <param name="pageData">设备列表页数据</param>
	extension(DeviceListData pageData) {
		/// <summary>
		/// 获取设备列表的每页数量选项
		/// </summary>
		/// <returns>每页数量选项</returns>
		public ImmutableArray<int> GetPageSizeOptions() =>
			Create(DeviceAndUserOptions, pageData.Pagination.PageSize);
	}

	/// <summary>
	/// 为 <see cref="UserListData"/> 提供分页选项相关的扩展方法组
	/// </summary>
	/// <param name="pageData">用户列表页数据</param>
	extension(UserListData pageData) {
		/// <summary>
		/// 获取用户列表的每页数量选项
		/// </summary>
		/// <returns>每页数量选项</returns>
		public ImmutableArray<int> GetPageSizeOptions() =>
			Create(DeviceAndUserOptions, pageData.Pagination.PageSize);
	}

	/// <summary>
	/// 为 <see cref="LogListData"/> 提供分页选项相关的扩展方法组
	/// </summary>
	/// <param name="pageData">日志列表页数据</param>
	extension(LogListData pageData) {
		/// <summary>
		/// 获取日志列表的每页数量选项
		/// </summary>
		/// <returns>每页数量选项</returns>
		public ImmutableArray<int> GetPageSizeOptions() =>
			Create(LogOptions, pageData.Pagination.PageSize);
	}

	/// <summary>
	/// 创建每页数量选项
	/// </summary>
	/// <param name="fixedOptions">固定选项</param>
	/// <param name="currentPageSize">当前有效每页数量</param>
	/// <returns>每页数量选项</returns>
	private static ImmutableArray<int> Create(ImmutableArray<int> fixedOptions, int currentPageSize) =>
		fixedOptions.Contains(currentPageSize) ? fixedOptions : fixedOptions.Add(currentPageSize);
}