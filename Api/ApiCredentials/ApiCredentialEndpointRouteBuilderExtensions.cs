namespace DeviceStatusBeacon.Api.ApiCredentials;

/// <summary>
/// API 凭据管理内部端点注册扩展方法
/// </summary>
public static class ApiCredentialEndpointRouteBuilderExtensions {
	/// <summary>
	/// 为 <see cref="IEndpointRouteBuilder"/> 提供 API 凭据管理端点注册方法
	/// </summary>
	/// <param name="endpoints">内部 API 路由组</param>
	extension(IEndpointRouteBuilder endpoints) {
		/// <summary>
		/// 注册个人和管理员的 API 凭据管理端点
		/// </summary>
		/// <returns>当前端点构建器</returns>
		public IEndpointRouteBuilder MapApiCredentialInternalApiEndpoints() {
			var group = endpoints.MapGroup("")
				.WithTags("InternalApiCredentials")
				.WithRateLimit(RateLimitCategory.ManagementWrite);

			// 个人入口由账号设置服务从登录主体确定所属用户
			var account = group.MapGroup("/account/api-credentials")
				.RequireAuthorization(AuthorizationPolicyNames.InteractiveUser);

			account.MapPost("", ApiCredentialHandlers.CreateAccountApiCredentialAsync)
				.WithName("CreateAccountApiCredential");

			var accountCredential = account.MapGroup("/{apiCredentialId:guid}");

			accountCredential.MapPut("/display-name", ApiCredentialHandlers.SetAccountApiCredentialDisplayNameAsync)
				.WithName("SetAccountApiCredentialDisplayName");

			accountCredential.MapPut("/role", ApiCredentialHandlers.SetAccountApiCredentialRoleAsync)
				.WithName("SetAccountApiCredentialRole");

			accountCredential.MapPut("/enabled", ApiCredentialHandlers.SetAccountApiCredentialEnabledAsync)
				.WithName("SetAccountApiCredentialEnabled");

			accountCredential.MapPost("/reset-secret-key", ApiCredentialHandlers.ResetAccountApiCredentialSecretKeyAsync)
				.WithName("ResetAccountApiCredentialSecretKey");

			accountCredential.MapDelete("", ApiCredentialHandlers.DeleteAccountApiCredentialAsync)
				.WithName("DeleteAccountApiCredential");

			// 管理员入口从路由绑定所属用户 ID，由访问管理服务限定凭据归属
			var admin = group.MapGroup("/users/{userId:guid}/api-credentials")
				.RequireAuthorization(AuthorizationPolicyNames.InteractiveAdminOnly);

			admin.MapPost("", ApiCredentialHandlers.CreateUserApiCredentialAsync)
				.WithName("CreateUserApiCredential");

			var adminCredential = admin.MapGroup("/{apiCredentialId:guid}");

			adminCredential.MapPut("/display-name", ApiCredentialHandlers.SetUserApiCredentialDisplayNameAsync)
				.WithName("SetUserApiCredentialDisplayName");

			adminCredential.MapPut("/role", ApiCredentialHandlers.SetUserApiCredentialRoleAsync)
				.WithName("SetUserApiCredentialRole");

			adminCredential.MapPut("/enabled", ApiCredentialHandlers.SetUserApiCredentialEnabledAsync)
				.WithName("SetUserApiCredentialEnabled");

			adminCredential.MapPost("/reset-secret-key", ApiCredentialHandlers.ResetUserApiCredentialSecretKeyAsync)
				.WithName("ResetUserApiCredentialSecretKey");

			adminCredential.MapDelete("", ApiCredentialHandlers.DeleteUserApiCredentialAsync)
				.WithName("DeleteUserApiCredential");

			return endpoints;
		}
	}
}