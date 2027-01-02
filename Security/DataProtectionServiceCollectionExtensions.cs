using Microsoft.AspNetCore.DataProtection;

namespace DeviceStatusBeacon.Security;

/// <summary>
/// 数据保护配置扩展方法
/// </summary>
public static class DataProtectionServiceCollectionExtensions {
	/// <summary>
	/// 为 <see cref="IServiceCollection"/> 提供数据保护配置相关的扩展方法组
	/// </summary>
	/// <param name="services">将要添加服务的 <see cref="IServiceCollection"/></param>
	extension(IServiceCollection services) {
		/// <summary>
		/// 依据配置注册数据保护 API 到 <see cref="IServiceCollection"/> 中
		/// </summary>
		/// <param name="configuration">传入的配置</param>
		/// <param name="dbDirectoryInfo">数据库目录信息</param>
		/// <returns>当前的 <see cref="IServiceCollection"/>，用于链式调用</returns>
		/// <exception cref="InvalidOperationException">当未指定数据保护密钥目录的父目录且数据库目录不可用时</exception>
		/// <exception cref="IOException">当创建数据保护密钥目录失败时</exception>
		public IServiceCollection AddDataProtectionWithConfiguration(IConfiguration configuration, DirectoryInfo? dbDirectoryInfo) {
			// 配置数据保护 API
			var dpBuilder = services.AddDataProtection().SetApplicationName("DeviceStatusBeacon");

			// 配置数据保护密钥存储目录
			// 如果配置中显式禁用了覆盖发现，则不进行任何操作，使用数据保护 API 的默认行为
			if (configuration.GetValue("DataProtection:OverrideDiscovery", true)) {
				// 尝试从配置中获取数据保护密钥目录的父目录
				var dpKeysDirectoryParent = configuration["DataProtection:KeysDirectoryParent"];

				// 如果配置中未指定数据保护密钥目录的父目录，则使用数据库目录作为父目录
				var dpKeysDirectoryParentInfo = (string.IsNullOrWhiteSpace(dpKeysDirectoryParent) ? dbDirectoryInfo : new DirectoryInfo(dpKeysDirectoryParent))
					?? throw new InvalidOperationException("Data protection keys directory parent is not specified and database directory is also unavailable.");

				// 创建数据保护密钥目录并配置数据保护 API 使用该目录存储密钥
				var dpKeysDirectoryInfo = dpKeysDirectoryParentInfo.CreateSubdirectory("DataProtection-Keys");
				dpBuilder.PersistKeysToFileSystem(dpKeysDirectoryInfo);
			}

			return services;
		}
	}
}