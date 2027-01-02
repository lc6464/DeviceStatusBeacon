using System.Net;
using System.Reflection;
using System.Security.Claims;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Mvc.ApplicationModels;
using Microsoft.AspNetCore.Mvc.RazorPages;
using Microsoft.AspNetCore.Mvc.RazorPages.Infrastructure;
using Microsoft.AspNetCore.RateLimiting;

namespace DeviceStatusBeacon.Security.RateLimiting;

/// <summary>
/// 请求限流和认证失败阻断配置扩展方法
/// </summary>
internal static class RateLimitingServiceCollectionExtensions {
	/// <summary>
	/// 并发限流器的分区键
	/// </summary>
	/// <remarks>
	/// 应用和用户并发限流器分别维护各自的分区。用户标识缺失时，这些请求在用户限流器中共用一个受限分区。
	/// </remarks>
	/// <param name="Category">参与并发限制的请求分类，未指定时跳过并发检查</param>
	/// <param name="UserId">按用户限制并发时从身份声明中读取的用户标识</param>
	private readonly record struct ConcurrencyPartitionKey(RateLimitCategory? Category, string? UserId = null);

	/// <summary>
	/// 滑动窗口限流器的分区键
	/// </summary>
	/// <remarks>已认证请求按主体类型、主体 ID 和请求分类分别计数，匿名请求按来源 IP 地址共用默认额度。</remarks>
	/// <param name="Category">请求分类</param>
	/// <param name="Kind">主体类型，匿名请求使用 <see cref="PrincipalKind.Unknown"/>，仅不限频的请求使用 null</param>
	/// <param name="PrincipalId">已认证主体的唯一标识符</param>
	/// <param name="Address">匿名请求的远程 IP 地址</param>
	private readonly record struct FrequencyPartitionKey(
		RateLimitCategory Category,
		PrincipalKind? Kind,
		Guid? PrincipalId = null,
		IPAddress? Address = null);

	/// <summary>
	/// 不参与并发限制的请求共用的分区
	/// </summary>
	private static readonly RateLimitPartition<ConcurrencyPartitionKey> UnrestrictedConcurrency =
		RateLimitPartition.GetNoLimiter(new ConcurrencyPartitionKey(Category: null));

	/// <summary>
	/// 未匹配端点的请求和 OPTIONS 请求共用的不限频分区
	/// </summary>
	/// <remarks>即使无法取得远程地址，匿名请求也有明确的主体类型，避免误用此分区。</remarks>
	private static readonly RateLimitPartition<FrequencyPartitionKey> UnrestrictedFrequency =
		RateLimitPartition.GetNoLimiter(new FrequencyPartitionKey(RateLimitCategory.Default, Kind: null));

	/// <summary>
	/// Razor 页面处理方法的限流分类元数据
	/// </summary>
	/// <remarks>仅记录显式指定限流分类的处理方法，未指定的处理方法沿用页面的限流分类。</remarks>
	/// <param name="Overrides">显式标注了 <see cref="RateLimitAttribute"/> 的处理方法及其对应特性</param>
	private sealed record PageHandlerRateLimitMetadata(Dictionary<MethodInfo, RateLimitAttribute> Overrides);

	/// <summary>
	/// 端点和页面处理方法均未指定分类时共用的默认限流特性
	/// </summary>
	private static readonly RateLimitAttribute DefaultRateLimit = new(RateLimitCategory.Default);

	/// <summary>
	/// 为 <see cref="IServiceCollection"/> 提供请求限流和认证失败阻断相关的扩展方法组
	/// </summary>
	/// <param name="services">将要添加服务的 <see cref="IServiceCollection"/></param>
	extension(IServiceCollection services) {
		/// <summary>
		/// 注册认证失败阻断服务和 HTTP 请求限流器
		/// </summary>
		/// <param name="configuration">应用配置</param>
		/// <returns>当前的 <see cref="IServiceCollection"/>，用于链式调用</returns>
		public IServiceCollection AddApplicationRateLimiting(IConfiguration configuration) {
			// 登录页和签名认证处理器始终依赖阻断服务，其开关独立于请求限流
			services.AddAuthenticationFailureBlocking(configuration.GetSection("AuthenticationFailureBlocking"));

			var rateLimiting = configuration.GetSection("RateLimiting");
			if (!rateLimiting.GetValue("Enabled", true)) {
				// 保留 UseRateLimiter 所需的框架服务，不配置限流策略和页面约定
				return services.AddRateLimiter();
			}

			// 页面处理方法上的特性不会自动加入端点元数据，需在构建页面模型时收集
			services.Configure<RazorPagesOptions>(options =>
				options.Conventions.AddFolderApplicationModelConvention("/", ConfigurePageHandlerRateLimits));

			var agentChatGlobalConcurrency = rateLimiting.GetPositive("AgentChatGlobalConcurrency", 10);
			var agentChatUserConcurrency = rateLimiting.GetPositive("AgentChatUserConcurrency", 3);

			// 组合限流器不会释放内部限流器，分别注册为单例，由容器在应用停止时释放
			var limiterGroup = typeof(RateLimitingServiceCollectionExtensions);

			// GetKeyedServices 按注册顺序返回限流器，组合限流器也按此顺序申请许可
			// 频率限流器必须最后注册，避免并发超限的对话消耗频率额度
			services.AddKeyedSingleton(limiterGroup, (_, _) =>
				CreateAgentChatConcurrencyLimiter(agentChatGlobalConcurrency, partitionByUser: false));
			services.AddKeyedSingleton(limiterGroup, (_, _) =>
				CreateAgentChatConcurrencyLimiter(agentChatUserConcurrency, partitionByUser: true));
			services.AddKeyedSingleton(limiterGroup, (_, _) => CreateRequestFrequencyLimiter(rateLimiting));

			services.AddSingleton(provider => PartitionedRateLimiter.CreateChained(
				[.. provider.GetKeyedServices<PartitionedRateLimiter<HttpContext>>(limiterGroup)]))
				.AddOptions<RateLimiterOptions>().Configure<PartitionedRateLimiter<HttpContext>>((options, limiter) => {
					options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
					options.GlobalLimiter = limiter;
				});
			return services.AddRateLimiter();
		}

		/// <summary>
		/// 注册认证失败阻断配置及按来源地址统计失败次数的单例服务
		/// </summary>
		/// <param name="section">认证失败阻断配置节</param>
		private void AddAuthenticationFailureBlocking(IConfigurationSection section) =>
			// 启动时校验配置，由依赖注入容器创建并释放持有缓存的服务
			services.AddSingleton(new AuthenticationFailureBlockingConfiguration(
				Enabled: section.GetValue("Enabled", true),
				LoginFailureLimit: section.GetPositive("LoginFailureLimit", 15),
				SignatureFailureLimit: section.GetPositive("SignatureFailureLimit", 15),
				Window: TimeSpan.FromMinutes(section.GetPositive("WindowMinutes", 5)),
				BlockDuration: TimeSpan.FromMinutes(section.GetPositive("BlockMinutes", 5))))
				.AddSingleton<AuthenticationFailureBlockService>();
	}

	/// <summary>
	/// 将页面处理方法上声明的限流分类添加到页面端点元数据中
	/// </summary>
	/// <param name="page">当前 Razor 页面的应用模型</param>
	private static void ConfigurePageHandlerRateLimits(PageApplicationModel page) {
		Dictionary<MethodInfo, RateLimitAttribute>? overrides = null;
		foreach (var handler in page.HandlerMethods) {
			if (handler.Attributes.OfType<RateLimitAttribute>().FirstOrDefault() is { } limit) {
				overrides ??= [];
				overrides.Add(handler.MethodInfo, limit);
			}
		}

		if (overrides is not null) {
			page.EndpointMetadata.Add(new PageHandlerRateLimitMetadata(overrides));
		}
	}

	/// <summary>
	/// 根据请求分类和主体划分频率额度，匿名请求按来源地址计数
	/// </summary>
	/// <param name="section">请求限流配置节</param>
	/// <returns>按滑动窗口计数的分区限流器</returns>
	private static PartitionedRateLimiter<HttpContext> CreateRequestFrequencyLimiter(IConfigurationSection section) {
		var anonymousLimit = section.GetPositive("AnonymousPerMinute", 30);
		var authenticatedLimits = new Dictionary<RateLimitCategory, int> {
			[RateLimitCategory.Default] = section.GetPositive("AuthenticatedPerMinute", 120),
			[RateLimitCategory.Read] = section.GetPositive("ReadPerMinute", 60),
			[RateLimitCategory.LogWrite] = section.GetPositive("LogWritePerMinute", 30),
			[RateLimitCategory.ManagementWrite] = section.GetPositive("ManagementWritePerMinute", 15),
			[RateLimitCategory.AgentChat] = section.GetPositive("AgentChatPerMinute", 10)
		};

		return PartitionedRateLimiter.Create<HttpContext, FrequencyPartitionKey>(context => {
			// 未匹配端点的请求和 OPTIONS 请求均不计入频率额度
			if (context.GetEndpoint() is null || HttpMethods.IsOptions(context.Request.Method)) {
				return UnrestrictedFrequency;
			}

			// 已认证请求按主体类型、主体 ID 和请求分类分别计数，匿名请求按来源 IP 地址共用默认额度
			var (principalKind, principalId, _) = context.User.GetAuthenticatedPrincipalInfo();
			if (principalId is null) {
				FrequencyPartitionKey anonymousKey = new(RateLimitCategory.Default, PrincipalKind.Unknown,
					Address: context.Connection.RemoteIpAddress);
				return RateLimitPartition.GetSlidingWindowLimiter(anonymousKey, _ => CreateSlidingWindowOptions(anonymousLimit));
			}

			FrequencyPartitionKey principalKey = new(context.GetRateLimitCategory(), principalKind, principalId);
			return RateLimitPartition.GetSlidingWindowLimiter(principalKey,
				partition => CreateSlidingWindowOptions(authenticatedLimits[partition.Category]));
		});
	}

	/// <summary>
	/// 创建仅限制 Agent 对话并发数的分区限流器
	/// </summary>
	/// <remarks>该入口只接受交互式用户，直接复用 Cookie 中的用户标识。</remarks>
	/// <param name="limit">同时执行的对话请求上限</param>
	/// <param name="partitionByUser">按用户 ID 划分并发额度时为 true，整个应用实例共用额度时为 false</param>
	/// <returns>按用户或当前应用实例限制并发数的限流器</returns>
	private static PartitionedRateLimiter<HttpContext> CreateAgentChatConcurrencyLimiter(int limit, bool partitionByUser) =>
		PartitionedRateLimiter.Create<HttpContext, ConcurrencyPartitionKey>(context => {
			var category = context.GetRateLimitCategory();
			if (category != RateLimitCategory.AgentChat) {
				return UnrestrictedConcurrency;
			}

			var userId = partitionByUser ? context.User.FindFirstValue(ClaimTypes.NameIdentifier) : null;
			ConcurrencyPartitionKey key = new(category, userId);
			return RateLimitPartition.GetConcurrencyLimiter(key, _ => new ConcurrencyLimiterOptions {
				PermitLimit = limit,
				QueueLimit = 0
			});
		});

	/// <summary>
	/// 创建请求频率限制使用的滑动窗口配置
	/// </summary>
	/// <remarks>一分钟的窗口分为六段，每十秒移出最早的一段。超限请求直接拒绝，不排队等待。</remarks>
	/// <param name="limit">一分钟内允许的请求次数</param>
	/// <returns>指定请求次数上限的滑动窗口配置</returns>
	private static SlidingWindowRateLimiterOptions CreateSlidingWindowOptions(int limit) => new() {
		PermitLimit = limit,
		Window = TimeSpan.FromMinutes(1),
		SegmentsPerWindow = 6,
		QueueLimit = 0
	};

	/// <summary>
	/// 为 <see cref="HttpContext"/> 提供请求限流分类相关的扩展方法组
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	extension(HttpContext context) {
		/// <summary>
		/// 获取当前请求使用的限流分类
		/// </summary>
		/// <remarks>
		/// 同一 Razor 页面的处理方法共用一个端点。页面模型类上的 <see cref="RateLimitAttribute"/> 指定页面的限流分类，
		/// 处理方法上的特性仅在选中该方法时覆盖页面的分类。两处均未指定时使用默认额度。
		/// </remarks>
		/// <returns>当前请求使用的限流分类</returns>
		private RateLimitCategory GetRateLimitCategory() {
			var metadata = context.GetEndpoint()?.Metadata;

			// 未匹配端点的请求和 OPTIONS 请求返回默认分类以跳过对话并发检查，频率限流器也会跳过此类请求
			if (metadata is null || HttpMethods.IsOptions(context.Request.Method)) {
				return RateLimitCategory.Default;
			}

			// API 端点和未在处理方法上指定分类的页面只需读取端点特性
			var endpointLimit = metadata.GetMetadata<RateLimitAttribute>() ?? DefaultRateLimit;
			if (metadata.GetMetadata<PageHandlerRateLimitMetadata>() is not { } handlerLimits) {
				return endpointLimit.Category;
			}

			// 同一请求的并发和频率检查共用已选定的分类，避免重复选择页面处理方法
			if (context.Features.Get<RateLimitAttribute>() is { } cachedLimit) {
				return cachedLimit.Category;
			}

			// 限流中间件执行时 Razor Pages 尚未选择处理方法，按当前请求和路由数据构造页面上下文
			var page = new PageContext {
				HttpContext = context,
				RouteData = context.GetRouteData(),
				ActionDescriptor = metadata.GetRequiredMetadata<CompiledPageActionDescriptor>()
			};

			// 复用框架对命名处理方法和 HEAD 请求的选择规则，同一 HTTP 方法可对应多个处理方法
			var handler = context.RequestServices.GetRequiredService<IPageHandlerMethodSelector>().Select(page);

			// 映射中只包含显式标注了分类的方法，未选中方法或所选方法未标注时沿用端点分类
			var selectedLimit = handler is null
				? endpointLimit
				: handlerLimits.Overrides.GetValueOrDefault(handler.MethodInfo, endpointLimit);

			// 将选定的分类缓存到请求上下文中，避免反复选择处理方法
			context.Features.Set(selectedLimit);
			return selectedLimit.Category;
		}
	}

	/// <summary>
	/// 为 <see cref="IConfigurationSection"/> 提供限流配置读取相关的扩展方法组
	/// </summary>
	/// <param name="section">限流或认证失败阻断配置节</param>
	extension(IConfigurationSection section) {
		/// <summary>
		/// 读取正整数配置项，未指定时使用默认值
		/// </summary>
		/// <param name="key">配置项名称</param>
		/// <param name="fallback">缺少配置时使用的正整数默认值</param>
		/// <returns>配置项的值或默认值</returns>
		/// <exception cref="InvalidOperationException">配置值不是正整数</exception>
		private int GetPositive(string key, int fallback) {
			var value = section.GetValue(key, fallback);
			return value > 0 ? value : throw new InvalidOperationException($"{section.Path}:{key} 必须是正整数。");
		}
	}
}