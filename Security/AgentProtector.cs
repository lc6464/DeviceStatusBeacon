using System.Runtime.CompilerServices;
using System.Text;
using Microsoft.AspNetCore.DataProtection;

namespace DeviceStatusBeacon.Security;

/// <summary>
/// 通过 ASP.NET Core 数据保护 API 保护和解密 Agent 相关数据
/// </summary>
/// <param name="dataProtectionProvider">应用的数据保护提供程序</param>
public sealed class AgentProtector(IDataProtectionProvider dataProtectionProvider) {
	/// <summary>
	/// 传递给 <see cref="IDataProtectionProvider.CreateProtector(string)"/> 的目的字符串
	/// </summary>
	private const string DataProtectionPurpose = "Agent";

	/// <summary>
	/// Agent 相关数据的保护器
	/// </summary>
	private readonly IDataProtector protector = dataProtectionProvider.CreateProtector(DataProtectionPurpose);

	/// <summary>
	/// 通过数据保护 API 保护密钥
	/// </summary>
	/// <param name="plainKey">原始密钥</param>
	/// <returns>受保护的密钥</returns>
	[MethodImpl(MethodImplOptions.AggressiveInlining)]
	public byte[] ProtectKey(string plainKey) => protector.Protect(Encoding.UTF8.GetBytes(plainKey));

	/// <summary>
	/// 通过数据保护 API 解除保护密钥
	/// </summary>
	/// <param name="protectedKey">受保护的密钥</param>
	/// <returns>原始密钥</returns>
	[MethodImpl(MethodImplOptions.AggressiveInlining)]
	public string UnprotectKey(byte[] protectedKey) => Encoding.UTF8.GetString(protector.Unprotect(protectedKey));
}