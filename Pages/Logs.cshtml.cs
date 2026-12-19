using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace DeviceStatusBeacon.Pages;

/// <summary>
/// 日志总览页模型
/// </summary>
[Authorize(Policy = AuthorizationPolicyNames.InteractiveUser)]
[RateLimit(RateLimitCategory.Read)]
public class LogsModel(IDeviceStatusQueryService deviceStatusQueryService) : PageModel {
	/// <summary>
	/// 设备筛选关键字
	/// </summary>
	[BindProperty(SupportsGet = true, Name = "device")]
	public string? DeviceKeyword {
		get;
		set => field = string.IsNullOrWhiteSpace(value) ? null : value.Trim();
	}

	/// <summary>
	/// 是否按设备名称精确匹配
	/// </summary>
	[BindProperty(SupportsGet = true, Name = "exact")]
	public bool Exact { get; set; } = false;

	/// <summary>
	/// 页码
	/// </summary>
	[BindProperty(SupportsGet = true, Name = "pageNumber")]
	public int PageNumber { get; set; } = 1;

	/// <summary>
	/// 每页数量
	/// </summary>
	[BindProperty(SupportsGet = true, Name = "pageSize")]
	public int PageSize { get; set; } = 20;

	/// <summary>
	/// 开始时间，包含此时间
	/// </summary>
	[BindProperty(SupportsGet = true, Name = "from")]
	public DateTimeOffset? From { get; set; }

	/// <summary>
	/// 结束时间，不包含此时间
	/// </summary>
	[BindProperty(SupportsGet = true, Name = "to")]
	public DateTimeOffset? To { get; set; }

	/// <summary>
	/// 失败提示
	/// </summary>
	public string? ErrorMessage { get; private set; }

	/// <summary>
	/// 页面数据
	/// </summary>
	public LogListData PageData { get; private set; } = null!;

	/// <summary>
	/// 规范化后的分页数据
	/// </summary>
	public PaginationData Pagination => PageData.Pagination;

	/// <summary>
	/// 每页数量选项
	/// </summary>
	public int[] PageSizeOptions =>
		field ??= PageSizeOptionHelper.Create([20, 50, 100], Pagination.PageSize);

	/// <summary>
	/// 处理日志总览页加载
	/// </summary>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务，任务结果为页面或错误状态码</returns>
	public async Task<IActionResult> OnGetAsync(CancellationToken cancellationToken) {
		if (ModelState["from"]?.Errors.Count > 0 || ModelState["to"]?.Errors.Count > 0) {
			return BadRequest();
		}

		var session = deviceStatusQueryService.CreateQuerySessionAsync(User);
		try {
			PageData = await deviceStatusQueryService.GetLogsAsync(
				session,
				DeviceKeyword,
				PageNumber,
				PageSize,
				Exact,
				From,
				To,
				cancellationToken);
			return Page();
		} catch (DeviceStatusQueryException e) {
			ErrorMessage = e.Message;
			PageData = new(
				session.ToData(),
				PaginationData.Create(0, 1, PageSize, DeviceStatusQueryService.MaxLogQueryCount),
				[]);
			Response.StatusCode = e.StatusCode;
			return Page();
		}
	}
}