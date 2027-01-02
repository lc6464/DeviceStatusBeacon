namespace DeviceStatusBeacon.Extensions;

/// <summary>
/// 枚举相关的扩展方法
/// </summary>
public static class EnumExtensions {
	/// <summary>
	/// 为 <see cref="TEnum"/> 提供枚举值定义判定的扩展方法组
	/// </summary>
	/// <param name="value">当前要判定是否为已定义枚举值的枚举实例</param>
	extension<TEnum>(TEnum value) where TEnum : struct, Enum {
		/// <summary>
		/// 判断当前枚举值是否为已定义的枚举值
		/// </summary>
		/// <returns>如果当前枚举值已定义，则返回 true；否则返回 false</returns>
		public bool IsDefined() => Enum.IsDefined(value);
	}
}