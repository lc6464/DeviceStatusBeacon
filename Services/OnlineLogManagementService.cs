using System.Net;
using Microsoft.Data.Sqlite;

namespace DeviceStatusBeacon.Services;

/// <summary>
/// 在线日志管理服务
/// </summary>
public sealed class OnlineLogManagementService(DeviceStatusBeaconContext dbContext) {
	/// <summary>
	/// 为指定设备创建一条在线日志
	/// </summary>
	/// <param name="deviceId">路由中指定的目标设备 ID</param>
	/// <param name="command">在线日志创建请求</param>
	/// <param name="reporterRemoteAddress">请求来源的远程地址</param>
	/// <param name="interactiveUserId">交互式代提交时的登录用户 ID</param>
	/// <param name="signatureEntity">签名认证阶段缓存的设备或 API 凭据</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务，任务结果为在线日志创建结果</returns>
	public async Task<CreateOnlineLogCommandResult> CreateAsync(
		Guid deviceId,
		CreateOnlineLogCommand command,
		IPAddress? reporterRemoteAddress,
		Guid? interactiveUserId,
		IHasProtectedSecretKey? signatureEntity,
		CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new OnlineLogManagementException(StatusCodes.Status422UnprocessableEntity, message));

		// 根据认证入口确定提交来源，设备只能为自身上报
		var submitterKind = (interactiveUserId, signatureEntity) switch {
			// 如果当前主体就是设备本身，则目标设备必须与该设备完全一致
			(null, Device device) when device.DeviceId == deviceId => PrincipalKind.Device,
			(null, Device) => throw new OnlineLogManagementException(StatusCodes.Status403Forbidden, "设备主体只能向自身写入日志。"),

			// 代提交应当有能被识别的交互式用户或 API 凭据
			(null, ApiCredential) => PrincipalKind.ApiCredential,
			(Guid, null) => PrincipalKind.User,

			_ => throw new OnlineLogManagementException(StatusCodes.Status403Forbidden, "未能识别提交日志的主体。")
		};

		// 在代提交时检查目标设备是否存在
		if (submitterKind != PrincipalKind.Device
			&& !await dbContext.Devices.AsNoTracking().AnyAsync(d => d.DeviceId == deviceId, cancellationToken)) {
			throw new OnlineLogManagementException(StatusCodes.Status404NotFound, "未找到指定的目标设备。");
		}

		// 如果是 API 凭据代提交，可得到不为 null 的 ApiCredential 实例
		var credential = signatureEntity as ApiCredential;

		// 按服务端时间写入日志，同时记录提交方式及代提交用户和凭据的 ID
		var newLog = new OnlineLog {
			DeviceId = deviceId,
			LogTime = DateTime.UtcNow,
			ReportedAddresses = command.ReportedAddresses!.Value,
			ReporterRemoteAddress = reporterRemoteAddress,
			SubmitterKind = submitterKind,
			SubmittedByUserId = credential?.UserId ?? interactiveUserId,
			SubmittedByApiCredentialId = credential?.ApiCredentialId,
			Message = command.Message?.Trim() // Message 可能为 null，但不会是空白字符串，直接 ?.Trim() 即可
		};

		try {
			dbContext.OnlineLogs.Add(newLog);
			await dbContext.SaveChangesAsync(cancellationToken);
		} catch (DbUpdateException e) when (e.InnerException is SqliteException { SqliteExtendedErrorCode: 787 }) {
			throw new OnlineLogManagementException(StatusCodes.Status404NotFound, "目标设备、提交用户或 API 凭据已不存在。");
		}

		return new(
			newLog.OnlineLogId,
			newLog.DeviceId,
			newLog.LogTime);
	}

	/// <summary>
	/// 更新单条在线日志的附加消息
	/// </summary>
	/// <param name="onlineLogId">在线日志 ID</param>
	/// <param name="command">在线日志消息更新请求</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	public async Task UpdateMessageAsync(long onlineLogId, UpdateOnlineLogMessageCommand command, CancellationToken cancellationToken = default) {
		ArgumentNullException.ThrowIfNull(command);
		CommandValidation.EnsureValid(
			command,
			message => new OnlineLogManagementException(StatusCodes.Status422UnprocessableEntity, message));

		var updatedCount = await dbContext.OnlineLogs
			.Where(log => log.OnlineLogId == onlineLogId)
			.ExecuteUpdateAsync(
				log => log.SetProperty(entity => entity.Message, command.Message?.Trim()),
				cancellationToken);

		EnsureOnlineLogFound(updatedCount);
	}

	/// <summary>
	/// 删除单条在线日志
	/// </summary>
	/// <param name="onlineLogId">在线日志 ID</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>一个表示异步操作的任务</returns>
	public async Task DeleteAsync(long onlineLogId, CancellationToken cancellationToken = default) {
		var deletedCount = await dbContext.OnlineLogs
			.Where(log => log.OnlineLogId == onlineLogId)
			.ExecuteDeleteAsync(cancellationToken);

		EnsureOnlineLogFound(deletedCount);
	}

	/// <summary>
	/// 确保在线日志存在。
	/// </summary>
	/// <param name="affectedCount">受影响的行数</param>
	/// <exception cref="OnlineLogManagementException">未找到在线日志</exception>
	private static void EnsureOnlineLogFound(int affectedCount) {
		if (affectedCount == 0) {
			throw new OnlineLogManagementException(StatusCodes.Status404NotFound, "未找到指定的日志。");
		}
	}
}