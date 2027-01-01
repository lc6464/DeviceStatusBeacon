using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.Data.Sqlite;

namespace DeviceStatusBeacon.Services;

public sealed partial class AgentService {
	/// <summary>
	/// 获取当前账号保存的模型配置信息
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>模型配置信息，尚未保存时为 null</returns>
	public Task<AgentProviderInfo?> GetProviderInfoAsync(ClaimsPrincipal principal, CancellationToken cancellationToken = default) {
		var userId = GetCurrentUserId(principal);
		return dbContext.AgentProviderConfigurations
			.Where(provider => provider.UserId == userId)
			.Select(provider => new AgentProviderInfo(provider.Endpoint, provider.Model))
			.SingleOrDefaultAsync(cancellationToken);
	}

	/// <summary>
	/// 保存当前账号的完整模型配置
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="settings">完整模型配置</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>保存后的配置信息及是否为首次创建</returns>
	public async Task<(AgentProviderInfo Provider, bool Created)> SetProviderAsync(ClaimsPrincipal principal, AgentProviderSettings settings, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(settings);
		CommandValidation.EnsureValid(
			settings,
			message => new AgentException(StatusCodes.Status422UnprocessableEntity, message));

		// 去除模型配置各字段首尾的空白字符
		var userId = GetCurrentUserId(principal);
		var endpoint = settings.Endpoint.Trim();
		var model = settings.Model.Trim();

		// 保护 API Key，数据库只保存密文
		var protectedApiKey = agentProtector.ProtectKey(settings.ApiKey.Trim());

		// 在同一事务中更新或创建配置，避免并发首次保存时重复插入
		await using var transaction = await dbContext.Database.BeginTransactionAsync(cancellationToken);
		var updatedCount = await dbContext.AgentProviderConfigurations
			.Where(provider => provider.UserId == userId)
			.ExecuteUpdateAsync(setters => setters
				.SetProperty(provider => provider.Endpoint, endpoint)
				.SetProperty(provider => provider.Model, model)
				.SetProperty(provider => provider.ProtectedApiKey, protectedApiKey),
				cancellationToken);

		if (updatedCount == 0) {
			// 首次保存时使用当前用户 ID 作为配置主键
			dbContext.AgentProviderConfigurations.Add(new AgentProviderConfiguration {
				UserId = userId,
				Endpoint = endpoint,
				Model = model,
				ProtectedApiKey = protectedApiKey
			});
			try {
				await dbContext.SaveChangesAsync(cancellationToken);
			} catch (DbUpdateException e) when (e.InnerException is SqliteException { SqliteExtendedErrorCode: 787 }) {
				throw new AgentException(StatusCodes.Status404NotFound, "未找到当前用户");
			}
		}

		await transaction.CommitAsync(cancellationToken);
		return (new(endpoint, model), updatedCount == 0);
	}

	/// <summary>
	/// 删除当前账号的模型配置
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>删除任务，配置不存在时直接完成</returns>
	public async Task DeleteProviderAsync(ClaimsPrincipal principal, CancellationToken cancellationToken = default) {
		var userId = GetCurrentUserId(principal);
		await dbContext.AgentProviderConfigurations
			.Where(provider => provider.UserId == userId)
			.ExecuteDeleteAsync(cancellationToken);
	}

	/// <summary>
	/// 读取当前账号保存的完整模型配置
	/// </summary>
	/// <remarks>结果包含解密后的 API Key，不可返回给客户端</remarks>
	/// <param name="principal">当前登录主体</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>完整模型配置，尚未保存时为 null</returns>
	private async Task<AgentProviderSettings?> GetSavedProviderAsync(ClaimsPrincipal principal, CancellationToken cancellationToken) {
		var userId = GetCurrentUserId(principal);
		var provider = await dbContext.AgentProviderConfigurations
			.AsNoTracking()
			.SingleOrDefaultAsync(provider => provider.UserId == userId, cancellationToken);
		if (provider is null) {
			return null;
		}

		try {
			var apiKey = agentProtector.UnprotectKey(provider.ProtectedApiKey);
			return new(provider.Endpoint, provider.Model, apiKey);
		} catch (CryptographicException) {
			throw new AgentException(StatusCodes.Status500InternalServerError, "无法解密当前账号保存的 API Key，请重新填写并保存模型配置");
		}
	}
}