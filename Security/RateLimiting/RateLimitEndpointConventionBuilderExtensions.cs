namespace DeviceStatusBeacon.Security.RateLimiting;

/// <summary>
/// 请求限流使用的端点分类
/// </summary>
internal enum RateLimitCategory {
	/// <summary>
	/// 登录、登出及其他未分类的请求
	/// </summary>
	Default,

	/// <summary>
	/// 页面和 API 共用的读取额度
	/// </summary>
	Read,

	/// <summary>
	/// 设备上报、模拟提交、修改及删除日志
	/// </summary>
	LogWrite,

	/// <summary>
	/// 账户、用户及设备设置等页面写入
	/// </summary>
	ManagementWrite,

	/// <summary>
	/// 流式对话，不包括 Agent 页面本身
	/// </summary>
	AgentChat
}

/// <summary>
/// 指定端点的请求限流分类
/// </summary>
/// <remarks>Razor 页面的处理方法可以覆盖页面模型上的分类。</remarks>
/// <param name="category">请求限流分类</param>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
internal sealed class RateLimitAttribute(RateLimitCategory category) : Attribute {
	/// <summary>
	/// 当前端点或页面处理方法使用的请求限流分类
	/// </summary>
	public RateLimitCategory Category => category;
}

/// <summary>
/// 请求限流相关的端点约定扩展方法
/// </summary>
internal static class RateLimitEndpointConventionBuilderExtensions {
	/// <summary>
	/// 为端点和路由组提供限流分类配置
	/// </summary>
	/// <typeparam name="TBuilder">端点约定生成器类型</typeparam>
	/// <param name="builder">当前端点约定生成器</param>
	extension<TBuilder>(TBuilder builder) where TBuilder : IEndpointConventionBuilder {
		/// <summary>
		/// 指定当前端点或路由组使用的请求限流分类
		/// </summary>
		/// <param name="category">请求限流分类</param>
		/// <returns>当前端点约定生成器，用于链式调用</returns>
		public TBuilder WithRateLimit(RateLimitCategory category) =>
			builder.WithMetadata(new RateLimitAttribute(category));
	}
}