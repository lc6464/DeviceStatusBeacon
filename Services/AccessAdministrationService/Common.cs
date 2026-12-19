using Microsoft.AspNetCore.Identity;

namespace DeviceStatusBeacon.Services;

/// <summary>
/// 访问管理服务
/// </summary>
public sealed partial class AccessAdministrationService(
	DeviceStatusBeaconContext dbContext,
	UserManager<User> userManager,
	ILookupNormalizer lookupNormalizer,
	DataProtectorV1 dataProtector) : IAccessAdministrationService {
	/// <summary>
	/// 创建用户名查找条件
	/// </summary>
	/// <param name="value">原始用户名</param>
	/// <returns>用户名查找条件</returns>
	private IdentityNameLookup CreateUserNameLookup(string value) =>
		IdentityNameLookup.TryCreate(value, lookupNormalizer)
			?? throw new AccessAdministrationException(StatusCodes.Status404NotFound, "未找到指定的用户");

	/// <summary>
	/// 确保写入语句命中了目标用户或 API 凭据
	/// </summary>
	/// <param name="affectedCount">写入影响的行数</param>
	/// <param name="message">未命中目标时使用的错误消息</param>
	private static void EnsureEntityFound(int affectedCount, string message) {
		if (affectedCount == 0) {
			throw new AccessAdministrationException(StatusCodes.Status404NotFound, message);
		}
	}

	/// <summary>
	/// 将 Identity 操作失败转换为统一的服务层业务异常
	/// </summary>
	/// <param name="result">Identity 操作结果</param>
	private static void EnsureIdentitySucceeded(IdentityResult result) {
		if (result.Succeeded) {
			return;
		}

		// 按 Identity 错误码将用户名或邮箱重复映射为 409，其余失败映射为 422
		var statusCode = result.Errors.Any(error =>
			string.Equals(error.Code, nameof(IdentityErrorDescriber.DuplicateUserName), StringComparison.Ordinal)
			|| string.Equals(error.Code, nameof(IdentityErrorDescriber.DuplicateEmail), StringComparison.Ordinal))
			? StatusCodes.Status409Conflict
			: StatusCodes.Status422UnprocessableEntity;

		throw new AccessAdministrationException(statusCode, string.Join(Environment.NewLine, result.Errors.Select(error => error.Description)));
	}

	/// <summary>
	/// 根据用户 ID 查询用户
	/// </summary>
	/// <param name="userId">用户 ID</param>
	/// <returns>用户实体</returns>
	private async Task<User> FindUserByIdAsync(Guid userId) =>
		// 通过 UserManager 按 ID 查找用户，找不到时统一返回 404
		await userManager.FindByIdAsync(userId.ToString())
			?? throw new AccessAdministrationException(StatusCodes.Status404NotFound, "未找到指定的用户");

	/// <summary>
	/// 根据用户名查询用户
	/// </summary>
	/// <param name="userName">用户名</param>
	/// <returns>用户实体</returns>
	private async Task<User> FindUserByNameAsync(string userName) =>
		// UserManager 会按 Identity 的用户名归一化规则查找，避免服务层重复实现用户名匹配规则
		await userManager.FindByNameAsync(userName)
			?? throw new AccessAdministrationException(StatusCodes.Status404NotFound, "未找到指定的用户");

	/// <summary>
	/// 确保目标用户不是执行者自身
	/// </summary>
	/// <param name="targetUserId">目标用户 ID</param>
	/// <param name="executingUserId">执行者用户 ID</param>
	/// <param name="message">目标用户为执行者自身时使用的错误消息</param>
	private static void EnsureNotExecutingUser(Guid targetUserId, Guid? executingUserId, string message) {
		if (targetUserId == executingUserId) {
			throw new AccessAdministrationException(StatusCodes.Status403Forbidden, message);
		}
	}

	/// <summary>
	/// 确保角色值为已定义的主体角色
	/// </summary>
	/// <param name="role">待校验的角色值</param>
	/// <param name="message">角色无效时使用的错误消息</param>
	private static void EnsureDefinedRole(PrincipalRole role, string message) {
		if (!role.IsDefined()) {
			throw new AccessAdministrationException(StatusCodes.Status422UnprocessableEntity, message);
		}
	}
}