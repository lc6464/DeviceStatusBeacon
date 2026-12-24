using DeviceStatusBeacon.Api;
using DeviceStatusBeacon.Json;
using DeviceStatusBeacon.Routing;
using Microsoft.AspNetCore.Mvc.ViewFeatures;

var builder = WebApplication.CreateBuilder(args);
builder.ConfigureConsoleCommandStartup(args);

// 传递 HTTPS 默认证书配置
builder.Configuration["Kestrel:Certificates:Default:Path"] ??= builder.Configuration["Https:DefaultCertificate:Path"];
builder.Configuration["Kestrel:Certificates:Default:KeyPath"] ??= builder.Configuration["Https:DefaultCertificate:KeyPath"];

// 配置数据库上下文和数据保护 API
try {
	builder.Services
		.AddDbContextsWithConfiguration(builder.Configuration, out var dbDirectoryInfo)
		.AddDataProtectionWithConfiguration(builder.Configuration, dbDirectoryInfo);
} catch (InvalidOperationException e) {
	Console.Error.WriteLine(e.Message);
	return -1;
} catch (IOException e) {
	Console.Error.WriteLine("Failed to create necessary directories for database or data protection: " + e.Message);
	return -1;
}

// 注册自定义服务
builder.Services.AddCustomServices();
try {
	builder.Services.AddReverseProxyForwardedHeaders(builder.Configuration);
} catch (InvalidOperationException e) {
	Console.Error.WriteLine(e.Message);
	return -1;
} catch (FormatException e) {
	Console.Error.WriteLine(e.Message);
	return -1;
}

// 配置路由约束
builder.Services.Configure<RouteOptions>(options =>
	options.ConstraintMap["identityName"] = typeof(IdentityNameRouteConstraint));

// 注册 Razor Pages、认证与授权、验证器、JSON 序列化器和问题详情处理
builder.Services.AddRazorPages(options => options.Conventions.AuthorizeFolder("/", AuthorizationPolicyNames.InteractiveUser));
builder.Services.AddApplicationAuthenticationAndAuthorization();
builder.Services.AddApplicationRateLimiting(builder.Configuration);
builder.Services.AddAntiforgery(options => options.HeaderName = "RequestVerificationToken");
builder.Services.AddValidation();
builder.Services.ConfigureHttpJsonOptions(options => {
	options.SerializerOptions.Converters.Add(new IPAddressJsonConverter());
	options.SerializerOptions.Converters.Add(new ReportedAddressListJsonConverter());
});
builder.Services.AddProblemDetails(options => options.CustomizeProblemDetails = context =>
	context.ProblemDetails.Extensions["traceId"] = context.HttpContext.TraceIdentifier);

var app = builder.Build();

try {
	await app.Services.MigrateDatabaseAsync();
} catch (Exception e) {
	Console.Error.WriteLine("Failed to apply database migrations: " + e.Message);
	return -1;
}

try {
	var (shouldExit, exitCode) = await ConsoleDispatcher.DispatchAsync(args, app.Services);
	if (shouldExit) {
		return exitCode;
	}
} catch (Exception e) {
	Console.Error.WriteLine("Failed to dispatch console command: " + e.Message);
	return -1;
}

app.UseReverseProxyForwardedHeaders();

// 异常和空响应状态码交给  Error / StatusCode 页面处理
app.UseExceptionHandler(new ExceptionHandlerOptions {
	ExceptionHandlingPath = "/error",
	AllowStatusCode404Response = true
});
app.UseStatusCodePagesWithReExecute("/status-code/{0}");

// 复用 Razor 生成静态资源地址时使用的文件版本，只有版本匹配的资源才允许长期缓存
var fileVersionProvider = app.Services.GetRequiredService<IFileVersionProvider>();
app.UseStaticFiles(new StaticFileOptions {
	OnPrepareResponse = context => {
		var request = context.Context.Request;

		// 使用包含 PathBase 的完整路径，与 Razor 生成资源地址时使用相同的缓存键
		var path = request.PathBase.Add(request.Path).Value!;
		var queryString = request.QueryString.Value;

		// 跳过原始路径，直接比较版本化地址中的查询字符串
		var versioned = queryString?.StartsWith("?v=", StringComparison.Ordinal) == true
			&& fileVersionProvider.AddFileVersionToPath(request.PathBase, path)
				.AsSpan(path.Length).SequenceEqual(queryString);

		// 未版本化的资源仅允许浏览器短期缓存，过期后可通过 ETag 协商复用
		context.Context.Response.Headers.CacheControl = versioned
			? "public, max-age=31536000, immutable"
			: "private, max-age=600";
	}
});

// 禁止缓存 Razor 页面和所有 API 响应，包含认证、授权及限流失败时的响应
app.Use((context, next) => {
	context.Response.Headers.CacheControl = "no-cache, no-store";
	return next(context);
});

app.UseAuthentication();
app.UseAuthorization();
// 将请求限速中间件后置以复用端点策略选定的主体
app.UseRateLimiter();

app.MapApplicationApiEndpoints();
app.MapRazorPages();

app.Run();

return 0;