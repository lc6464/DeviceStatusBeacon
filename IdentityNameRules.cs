using System.Diagnostics.CodeAnalysis;
using System.Text.RegularExpressions;

namespace DeviceStatusBeacon;

/// <summary>
/// 身份标识名称规则
/// </summary>
public static partial class IdentityNameRules {
	/// <summary>
	/// 身份标识名称允许的最小长度
	/// </summary>
	public const int MinimumLength = 4;

	/// <summary>
	/// 身份标识名称允许的最大长度
	/// </summary>
	public const int MaximumLength = 64;

	/// <summary>
	/// 身份标识名称格式
	/// </summary>
	/// <remarks>不包含边界锚点，供 HTML 的 pattern 属性与服务端正则表达式共用</remarks>
	public const string Pattern = @"[A-Za-z0-9][A-Za-z0-9_\-]{2,62}[A-Za-z0-9]";

	/// <summary>
	/// 检查身份标识名称是否符合格式
	/// </summary>
	/// <param name="value">待检查的身份标识名称</param>
	/// <returns>如果身份标识名称符合规则，则返回 true；否则返回 false</returns>
	public static bool IsValid([NotNullWhen(true)] string? value) =>
		// 先排除空值和超长输入，再由正则表达式检查完整格式
		value?.Length <= MaximumLength
		&& IdentityNameRegex().IsMatch(value);

	/// <summary>
	/// 身份标识名称格式正则表达式
	/// </summary>
	/// <remarks>使用 \A 和 \z 匹配整个输入，防止 $ 接受末尾换行符</remarks>
	/// <returns>身份标识名称格式正则表达式</returns>
	[GeneratedRegex(@"\A" + Pattern + @"\z")]
	internal static partial Regex IdentityNameRegex();
}