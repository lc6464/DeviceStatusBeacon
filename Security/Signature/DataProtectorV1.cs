using System.Runtime.CompilerServices;
using Microsoft.AspNetCore.DataProtection;

namespace DeviceStatusBeacon.Security.Signature;

/// <summary>
/// 通过 ASP.NET Core 数据保护 API 保护和解密 V1 鉴权密钥
/// </summary>
/// <param name="dataProtectionProvider">应用的数据保护提供程序</param>
public sealed class DataProtectorV1(IDataProtectionProvider dataProtectionProvider) {
	/// <summary>
	/// 传递给 <see cref="IDataProtectionProvider.CreateProtector(string)"/> 的目的字符串
	/// </summary>
	private const string DataProtectionPurpose = "V1";

	/// <summary>
	/// 供设备和 API 凭据共用的 V1 密钥保护器
	/// </summary>
	private readonly IDataProtector protector = dataProtectionProvider.CreateProtector(DataProtectionPurpose);

	/// <summary>
	/// 通过数据保护 API 保护密钥
	/// </summary>
	/// <param name="plainKey">原始密钥</param>
	/// <returns>受保护的密钥</returns>
	[MethodImpl(MethodImplOptions.AggressiveInlining)]
	public byte[] ProtectKey(byte[] plainKey) => protector.Protect(plainKey);

	/// <summary>
	/// 通过数据保护 API 解除保护密钥
	/// </summary>
	/// <param name="protectedKey">受保护的密钥</param>
	/// <returns>原始密钥</returns>
	[MethodImpl(MethodImplOptions.AggressiveInlining)]
	public byte[] UnprotectKey(byte[] protectedKey) => protector.Unprotect(protectedKey);

	/// <summary>
	/// 通过数据保护 API 解除保护从实体中获取的受保护的密钥
	/// </summary>
	/// <param name="entity">对应的实体</param>
	/// <returns>实体的原始密钥</returns>
	[MethodImpl(MethodImplOptions.AggressiveInlining)]
	public ReadOnlySpan<byte> UnprotectKeyFromEntity(IHasProtectedSecretKey entity) =>
		UnprotectKey(entity.ProtectedSecretKey);
}