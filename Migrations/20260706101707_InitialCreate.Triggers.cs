using Microsoft.EntityFrameworkCore.Migrations;

namespace DeviceStatusBeacon.Migrations;

public partial class InitialCreate {
	/// <summary>
	/// 回滚初始迁移时需要删除的触发器名称
	/// </summary>
	private static readonly string[] TriggerNames = [
		SqliteTriggerNames.OnlineLogsDeviceSummaryAfterDelete,
		SqliteTriggerNames.OnlineLogsDeviceSummaryAfterUpdate,
		SqliteTriggerNames.OnlineLogsDeviceSummaryAfterInsert,
		SqliteTriggerNames.OnlineLogsPreventDeviceChange,
		SqliteTriggerNames.DevicesEntityAuthInfoVersionAfterDelete,
		SqliteTriggerNames.DevicesEntityAuthInfoVersionAfterAuthUpdate,
		SqliteTriggerNames.DevicesEntityAuthInfoVersionAfterInsert,
		SqliteTriggerNames.ApiCredentialDeviceEntityAuthInfoVersionAfterDelete,
		SqliteTriggerNames.ApiCredentialDeviceEntityAuthInfoVersionAfterUpdate,
		SqliteTriggerNames.ApiCredentialDeviceEntityAuthInfoVersionAfterInsert,
		SqliteTriggerNames.ApiCredentialsEntityAuthInfoVersionAfterDelete,
		SqliteTriggerNames.ApiCredentialsEntityAuthInfoVersionAfterUpdate,
		SqliteTriggerNames.ApiCredentialsEntityAuthInfoVersionAfterInsert
	];

	/// <summary>
	/// 创建初始迁移的全部 SQLite 触发器
	/// </summary>
	/// <remarks>
	/// 当前包含：
	/// <list type="bullet">
	/// <item><description>用于刷新 <c>EntityAuthInfoVersion</c> 的触发器组</description></item>
	/// <item><description>用于保护日志归属及同步设备最新日志摘要的触发器组</description></item>
	/// </list>
	/// </remarks>
	private static void CreateTriggers(MigrationBuilder migrationBuilder) {
		CreateEntityAuthInfoVersionTriggers(migrationBuilder);
		CreateOnlineLogTriggers(migrationBuilder);
	}

	/// <summary>
	/// 创建所有用于刷新 <c>EntityAuthInfoVersion</c> 的 SQLite 触发器
	/// </summary>
	/// <remarks>
	/// 当前只对自定义签名鉴权直接依赖的实体刷新版本号：
	/// <c>Device</c>、<c>ApiCredential</c> 及其直接授权关系。
	/// 浏览器侧 Identity 用户体系不参与这组触发器，以避免不必要的模型和迁移复杂度。
	/// </remarks>
	private static void CreateEntityAuthInfoVersionTriggers(MigrationBuilder migrationBuilder) {
		// 为凭据及其设备授权关系创建版本更新触发器
		// 应用通过版本号判断本地鉴权缓存是否失效
		EmitSimpleVersionTriggers(
			migrationBuilder,
			"ApiCredentials",
			SqliteTriggerNames.ApiCredentialsEntityAuthInfoVersionAfterInsert,
			SqliteTriggerNames.ApiCredentialsEntityAuthInfoVersionAfterUpdate,
			SqliteTriggerNames.ApiCredentialsEntityAuthInfoVersionAfterDelete,
			UpdateEntityAuthInfoVersionSql);

		EmitSimpleVersionTriggers(
			migrationBuilder,
			"ApiCredentialDevice",
			SqliteTriggerNames.ApiCredentialDeviceEntityAuthInfoVersionAfterInsert,
			SqliteTriggerNames.ApiCredentialDeviceEntityAuthInfoVersionAfterUpdate,
			SqliteTriggerNames.ApiCredentialDeviceEntityAuthInfoVersionAfterDelete,
			UpdateEntityAuthInfoVersionSql);

		// 设备更新仅在鉴权相关字段发生变化时刷新版本号
		migrationBuilder.Sql($$"""
			CREATE TRIGGER "{{SqliteTriggerNames.DevicesEntityAuthInfoVersionAfterInsert}}"
			AFTER INSERT ON "Devices"
			BEGIN
			{{UpdateEntityAuthInfoVersionSql}}
			END;

			CREATE TRIGGER "{{SqliteTriggerNames.DevicesEntityAuthInfoVersionAfterAuthUpdate}}"
			AFTER UPDATE OF "DeviceName", "NormalizedDeviceName", "ProtectedSecretKey", "DisplayName", "Enabled" ON "Devices"
			BEGIN
			{{UpdateEntityAuthInfoVersionSql}}
			END;

			CREATE TRIGGER "{{SqliteTriggerNames.DevicesEntityAuthInfoVersionAfterDelete}}"
			AFTER DELETE ON "Devices"
			BEGIN
			{{UpdateEntityAuthInfoVersionSql}}
			END;
			""");
	}

	/// <summary>
	/// 创建在线日志的设备归属保护及摘要同步触发器
	/// </summary>
	/// <remarks>
	/// 应用层写入日志时只需要维护 <c>OnlineLogs</c>，设备上的最新摘要由数据库统一回写。
	/// 这样可以避免不同写入入口各自执行第二次 <c>Device</c> 更新，减少规则分散和漏同步风险。
	/// </remarks>
	private static void CreateOnlineLogTriggers(MigrationBuilder migrationBuilder) =>
		// 禁止直接将已有日志转移给其他设备，在设备 ID 实际变化时中止更新
		// 更新日志时仅在 SET 包含摘要字段或日志 ID 时重新查询最新日志
		// 日志归属固定后，更新和删除均可根据 OLD.DeviceId 刷新同一台设备的摘要
		migrationBuilder.Sql($$"""
			CREATE TRIGGER "{{SqliteTriggerNames.OnlineLogsPreventDeviceChange}}"
			BEFORE UPDATE OF "DeviceId" ON "OnlineLogs"
			WHEN OLD."DeviceId" <> NEW."DeviceId"
			BEGIN
				SELECT RAISE(ABORT, 'OnlineLogs.DeviceId cannot be changed.');
			END;

			CREATE TRIGGER "{{SqliteTriggerNames.OnlineLogsDeviceSummaryAfterInsert}}"
			AFTER INSERT ON "OnlineLogs"
			BEGIN
			{{ApplyInsertedDeviceSummarySql}}
			END;

			CREATE TRIGGER "{{SqliteTriggerNames.OnlineLogsDeviceSummaryAfterUpdate}}"
			AFTER UPDATE OF "LogTime", "ReportedAddresses", "ReporterRemoteAddress", "OnlineLogId" ON "OnlineLogs"
			BEGIN
			{{RefreshDeviceSummarySql}}
			END;

			CREATE TRIGGER "{{SqliteTriggerNames.OnlineLogsDeviceSummaryAfterDelete}}"
			AFTER DELETE ON "OnlineLogs"
			BEGIN
			{{RefreshDeviceSummarySql}}
			END;
			""");

	/// <summary>
	/// 删除初始迁移创建的 SQLite 触发器
	/// </summary>
	/// <remarks>
	/// 迁移回滚时先统一删除触发器，再删除表结构，避免回滚顺序受数据库对象依赖影响。
	/// </remarks>
	private static void DropTriggers(MigrationBuilder migrationBuilder) {
		foreach (var triggerName in TriggerNames) {
			migrationBuilder.Sql($$"""DROP TRIGGER IF EXISTS "{{triggerName}}";""");
		}
	}

	/// <summary>
	/// 刷新 <c>EntityAuthInfoVersion</c> 的 SQL 片段
	/// </summary>
	/// <remarks>
	/// 版本值本身不承载业务语义，只需要在每次相关写入后变成一个新值即可。
	/// 因此直接使用 SQLite 的 <c>randomblob</c> 生成短随机十六进制字符串。
	/// </remarks>
	private const string UpdateEntityAuthInfoVersionSql = """
		UPDATE "Settings"
		SET "Value" = lower(hex(randomblob(16)))
		WHERE "Key" = 'EntityAuthInfoVersion';
		""";

	/// <summary>
	/// 为“插入、更新、删除均执行同一版本刷新逻辑”的表生成统一的触发器 SQL
	/// </summary>
	private static void EmitSimpleVersionTriggers(
		MigrationBuilder migrationBuilder,
		string tableName,
		string afterInsertTriggerName,
		string afterUpdateTriggerName,
		string afterDeleteTriggerName,
		string bodySql) =>
		migrationBuilder.Sql(BuildSimpleVersionTriggerSql(
			tableName,
			afterInsertTriggerName,
			afterUpdateTriggerName,
			afterDeleteTriggerName,
			bodySql));

	/// <summary>
	/// 构造适用于简单三段式表触发器的 SQL
	/// </summary>
	/// <remarks>
	/// 适用于“插入、更新、删除都执行相同版本刷新逻辑”的表，
	/// 用一个模板统一生成三类触发器，减少重复 SQL 文本。
	/// </remarks>
	/// <param name="tableName">需要挂接触发器的表名</param>
	/// <param name="afterInsertTriggerName">插入触发器名称</param>
	/// <param name="afterUpdateTriggerName">更新触发器名称</param>
	/// <param name="afterDeleteTriggerName">删除触发器名称</param>
	/// <param name="bodySql">触发器主体 SQL</param>
	/// <returns>创建触发器的 SQL 文本</returns>
	private static string BuildSimpleVersionTriggerSql(
		string tableName,
		string afterInsertTriggerName,
		string afterUpdateTriggerName,
		string afterDeleteTriggerName,
		string bodySql) => $$"""
		CREATE TRIGGER "{{afterInsertTriggerName}}"
		AFTER INSERT ON "{{tableName}}"
		BEGIN
		{{bodySql}}
		END;

		CREATE TRIGGER "{{afterUpdateTriggerName}}"
		AFTER UPDATE ON "{{tableName}}"
		BEGIN
		{{bodySql}}
		END;

		CREATE TRIGGER "{{afterDeleteTriggerName}}"
		AFTER DELETE ON "{{tableName}}"
		BEGIN
		{{bodySql}}
		END;
		""";

	/// <summary>
	/// 插入日志后直接写入设备摘要的 SQL 片段
	/// </summary>
	/// <remarks>正常上报由 SQLite 分配自增 ID，直接使用触发器上下文可以避免再按 <c>DeviceId</c> 回查 <c>OnlineLogs</c>。</remarks>
	private const string ApplyInsertedDeviceSummarySql = """
		UPDATE "Devices"
		SET (
			"LatestLogTime",
			"LatestReportedAddresses",
			"LatestReporterRemoteAddress"
		) = (
			NEW."LogTime",
			NEW."ReportedAddresses",
			NEW."ReporterRemoteAddress"
		)
		WHERE "DeviceId" = NEW."DeviceId";
		""";

	/// <summary>
	/// 更新或删除日志后重新计算设备摘要的 SQL 片段
	/// </summary>
	/// <remarks>
	/// 按日志 ID 倒序查询最后写入的记录，一次读取全部三个摘要字段。
	/// 删除设备的最后一条日志后，子查询没有结果，三个字段一并置空。
	/// </remarks>
	private const string RefreshDeviceSummarySql = """
		UPDATE "Devices"
		SET (
			"LatestLogTime",
			"LatestReportedAddresses",
			"LatestReporterRemoteAddress"
		) = (
			SELECT
				"LogTime",
				"ReportedAddresses",
				"ReporterRemoteAddress"
			FROM "OnlineLogs"
			WHERE "DeviceId" = OLD."DeviceId"
			ORDER BY "OnlineLogId" DESC
			LIMIT 1
		)
		WHERE "DeviceId" = OLD."DeviceId";
		""";
}