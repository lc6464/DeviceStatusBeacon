using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace DeviceStatusBeacon.Pages;

/// <summary>
/// Agent 页面模型
/// </summary>
/// <param name="agentService">智能分析服务</param>
[Authorize(Policy = AuthorizationPolicyNames.InteractiveDeviceManagement)]
public class AgentModel(AgentService agentService) : PageModel {
	/// <summary>
	/// 当前账号的模型配置信息
	/// </summary>
	public AgentProviderInfo? SavedProvider { get; private set; }

	/// <summary>
	/// 处理 Agent 页面加载
	/// </summary>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>页面加载任务</returns>
	public async Task OnGetAsync(CancellationToken cancellationToken) =>
		SavedProvider = await agentService.GetProviderInfoAsync(User, cancellationToken);
}