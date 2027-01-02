namespace DeviceStatusBeacon.Services.Contracts;

/// <summary>
/// 分页数据
/// </summary>
public sealed record PaginationData {
	/// <summary>
	/// 初始化分页数据
	/// </summary>
	/// <param name="totalCount">当前筛选条件下匹配到的数据总数</param>
	/// <param name="pageNumber">当前页码</param>
	/// <param name="pageSize">每页数量</param>
	public PaginationData(int totalCount, int pageNumber, int pageSize) {
		if (pageSize <= 0) {
			throw new ArgumentOutOfRangeException(nameof(pageSize), pageSize, "每页数量必须大于 0。");
		}

		TotalCount = totalCount;
		PageNumber = pageNumber;
		PageSize = pageSize;
	}

	/// <summary>
	/// 当前筛选条件下匹配到的数据总数
	/// </summary>
	public int TotalCount { get; init; }

	/// <summary>
	/// 当前页码
	/// </summary>
	public int PageNumber { get; init; }

	/// <summary>
	/// 每页数量
	/// </summary>
	public int PageSize { get; init; }

	/// <summary>
	/// 总页数
	/// </summary>
	public int TotalPages => GetTotalPages(TotalCount, PageSize);

	/// <summary>
	/// 是否存在上一页
	/// </summary>
	public bool HasPreviousPage => PageNumber > 1;

	/// <summary>
	/// 是否存在下一页
	/// </summary>
	public bool HasNextPage => PageNumber < TotalPages;

	/// <summary>
	/// 查询当前页时需要跳过的记录数
	/// </summary>
	internal int SkipCount => (PageNumber - 1) * PageSize;

	/// <summary>
	/// 将每页数量限制在允许范围内
	/// </summary>
	/// <param name="value">请求的每页数量</param>
	/// <param name="maximum">允许的每页最大数量</param>
	/// <returns>标准化后的每页数量</returns>
	internal static int NormalizePageSize(int value, int maximum) => Math.Clamp(value, 1, maximum);

	/// <summary>
	/// 根据查询数量上限和实际总页数创建分页数据
	/// </summary>
	/// <param name="totalCount">当前筛选条件下匹配到的数据总数</param>
	/// <param name="pageNumber">请求的页码</param>
	/// <param name="pageSize">请求的每页数量</param>
	/// <param name="maxPageSize">允许的每页最大数量</param>
	/// <returns>标准化后的分页数据</returns>
	internal static PaginationData Create(int totalCount, int pageNumber, int pageSize, int maxPageSize) {
		// 先限制每页数量，再根据实际总页数修正请求页码
		var normalizedPageSize = NormalizePageSize(pageSize, maxPageSize);
		var normalizedPageNumber = Math.Clamp(pageNumber, 1, GetTotalPages(totalCount, normalizedPageSize));

		return new(totalCount, normalizedPageNumber, normalizedPageSize);
	}

	/// <summary>
	/// 创建空结果的分页数据
	/// </summary>
	/// <param name="pageSize">请求的每页数量</param>
	/// <param name="maxPageSize">允许的每页最大数量</param>
	/// <returns>空结果的第一页分页数据</returns>
	internal static PaginationData CreateEmpty(int pageSize, int maxPageSize) =>
		new(0, 1, NormalizePageSize(pageSize, maxPageSize));

	/// <summary>
	/// 根据数据总数和每页数量计算总页数
	/// </summary>
	/// <param name="totalCount">数据总数</param>
	/// <param name="pageSize">每页数量</param>
	/// <returns>总页数</returns>
	public static int GetTotalPages(int totalCount, int pageSize) {
		if (pageSize <= 0) {
			// 拒绝非正的每页数量
			throw new ArgumentOutOfRangeException(nameof(pageSize), pageSize, "每页数量必须大于 0。");
		}

		// 空结果保留第一页，非空时先减一再整除，避免总数接近 int.MaxValue 时加法溢出
		return totalCount == 0 ? 1 : ((totalCount - 1) / pageSize) + 1;
	}
}