using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable


namespace DeviceStatusBeacon.Migrations;

/// <inheritdoc />
public partial class InitialCreate : Migration {
	/// <inheritdoc />
	protected override void Up(MigrationBuilder migrationBuilder) {
		migrationBuilder.CreateTable(
			name: "AspNetRoles",
			columns: table => new {
				Id = table.Column<Guid>(type: "TEXT", nullable: false),
				Name = table.Column<string>(type: "TEXT", maxLength: 256, nullable: true),
				NormalizedName = table.Column<string>(type: "TEXT", maxLength: 256, nullable: true),
				ConcurrencyStamp = table.Column<string>(type: "TEXT", nullable: true)
			},
			constraints: table => table.PrimaryKey("PK_AspNetRoles", x => x.Id));

		migrationBuilder.CreateTable(
			name: "AspNetUsers",
			columns: table => new {
				Id = table.Column<Guid>(type: "TEXT", nullable: false),
				DisplayName = table.Column<string>(type: "TEXT", nullable: true),
				UserName = table.Column<string>(type: "TEXT", maxLength: 256, nullable: true),
				NormalizedUserName = table.Column<string>(type: "TEXT", maxLength: 256, nullable: true),
				Email = table.Column<string>(type: "TEXT", maxLength: 256, nullable: true),
				NormalizedEmail = table.Column<string>(type: "TEXT", maxLength: 256, nullable: true),
				EmailConfirmed = table.Column<bool>(type: "INTEGER", nullable: false),
				PasswordHash = table.Column<string>(type: "TEXT", nullable: true),
				SecurityStamp = table.Column<string>(type: "TEXT", nullable: true),
				ConcurrencyStamp = table.Column<string>(type: "TEXT", nullable: true),
				PhoneNumber = table.Column<string>(type: "TEXT", nullable: true),
				PhoneNumberConfirmed = table.Column<bool>(type: "INTEGER", nullable: false),
				TwoFactorEnabled = table.Column<bool>(type: "INTEGER", nullable: false),
				LockoutEnd = table.Column<DateTimeOffset>(type: "TEXT", nullable: true),
				LockoutEnabled = table.Column<bool>(type: "INTEGER", nullable: false),
				AccessFailedCount = table.Column<int>(type: "INTEGER", nullable: false)
			},
			constraints: table => {
				table.PrimaryKey("PK_AspNetUsers", x => x.Id);
				table.CheckConstraint("CK_AspNetUsers_DisplayName_Format", "\"DisplayName\" IS NULL\r\nOR (\r\n	length(\"DisplayName\") BETWEEN 1 AND 64\r\n	AND \"DisplayName\" = trim(\"DisplayName\")\r\n)");
			});

		migrationBuilder.CreateTable(
			name: "Devices",
			columns: table => new {
				DeviceId = table.Column<Guid>(type: "TEXT", nullable: false),
				DeviceName = table.Column<string>(type: "TEXT", nullable: false),
				NormalizedDeviceName = table.Column<string>(type: "TEXT", nullable: false),
				ProtectedSecretKey = table.Column<byte[]>(type: "BLOB", nullable: false),
				DisplayName = table.Column<string>(type: "TEXT", nullable: true),
				LatestLogTime = table.Column<DateTime>(type: "TEXT", nullable: true),
				LatestReportedAddresses = table.Column<string>(type: "TEXT", nullable: true),
				LatestReporterRemoteAddress = table.Column<string>(type: "TEXT", nullable: true),
				Enabled = table.Column<bool>(type: "INTEGER", nullable: false)
			},
			constraints: table => {
				table.PrimaryKey("PK_Devices", x => x.DeviceId);
				table.CheckConstraint("CK_Devices_DeviceName_IdentityFormat", "\"DeviceName\" GLOB '[A-Za-z0-9]*'\r\nAND \"DeviceName\" GLOB '*[A-Za-z0-9]'\r\nAND length(\"DeviceName\") BETWEEN 4 AND 64\r\nAND \"DeviceName\" NOT GLOB '*[^A-Za-z0-9_-]*'");
				table.CheckConstraint("CK_Devices_DisplayName_Format", "\"DisplayName\" IS NULL\r\nOR (\r\n	length(\"DisplayName\") BETWEEN 1 AND 64\r\n	AND \"DisplayName\" = trim(\"DisplayName\")\r\n)");
				table.CheckConstraint("CK_Devices_LatestReportedAddresses_JsonArrayShape", "\"LatestReportedAddresses\" IS NULL\r\nOR (\r\n	json_valid(\"LatestReportedAddresses\")\r\n	AND json_type(\"LatestReportedAddresses\") = 'array'\r\n	AND json_array_length(\"LatestReportedAddresses\") > 0\r\n)");
				table.CheckConstraint("CK_Devices_NormalizedDeviceName_IdentityFormat", "\"NormalizedDeviceName\" GLOB '[A-Z0-9]*'\r\nAND \"NormalizedDeviceName\" GLOB '*[A-Z0-9]'\r\nAND length(\"NormalizedDeviceName\") BETWEEN 4 AND 64\r\nAND \"NormalizedDeviceName\" NOT GLOB '*[^A-Z0-9_-]*'");
			});

		migrationBuilder.CreateTable(
			name: "Settings",
			columns: table => new {
				Key = table.Column<string>(type: "TEXT", nullable: false),
				Value = table.Column<string>(type: "TEXT", nullable: true)
			},
			constraints: table => {
				table.PrimaryKey("PK_Settings", x => x.Key);
				table.CheckConstraint("CK_Settings_Key_NotEmpty", "length(\"Key\") > 0");
			});

		migrationBuilder.CreateTable(
			name: "AspNetRoleClaims",
			columns: table => new {
				Id = table.Column<int>(type: "INTEGER", nullable: false)
					.Annotation("Sqlite:Autoincrement", true),
				RoleId = table.Column<Guid>(type: "TEXT", nullable: false),
				ClaimType = table.Column<string>(type: "TEXT", nullable: true),
				ClaimValue = table.Column<string>(type: "TEXT", nullable: true)
			},
			constraints: table => {
				table.PrimaryKey("PK_AspNetRoleClaims", x => x.Id);
				table.ForeignKey(
					name: "FK_AspNetRoleClaims_AspNetRoles_RoleId",
					column: x => x.RoleId,
					principalTable: "AspNetRoles",
					principalColumn: "Id",
					onDelete: ReferentialAction.Cascade);
			});

		migrationBuilder.CreateTable(
			name: "AgentProviderConfigurations",
			columns: table => new {
				UserId = table.Column<Guid>(type: "TEXT", nullable: false),
				Endpoint = table.Column<string>(type: "TEXT", nullable: false),
				Model = table.Column<string>(type: "TEXT", nullable: false),
				ProtectedApiKey = table.Column<byte[]>(type: "BLOB", nullable: false)
			},
			constraints: table => {
				table.PrimaryKey("PK_AgentProviderConfigurations", x => x.UserId);
				table.ForeignKey(
					name: "FK_AgentProviderConfigurations_AspNetUsers_UserId",
					column: x => x.UserId,
					principalTable: "AspNetUsers",
					principalColumn: "Id",
					onDelete: ReferentialAction.Cascade);
			});

		migrationBuilder.CreateTable(
			name: "ApiCredentials",
			columns: table => new {
				ApiCredentialId = table.Column<Guid>(type: "TEXT", nullable: false),
				DisplayName = table.Column<string>(type: "TEXT", nullable: false),
				UserId = table.Column<Guid>(type: "TEXT", nullable: false),
				ProtectedSecretKey = table.Column<byte[]>(type: "BLOB", nullable: false),
				Role = table.Column<int>(type: "INTEGER", nullable: false),
				Enabled = table.Column<bool>(type: "INTEGER", nullable: false)
			},
			constraints: table => {
				table.PrimaryKey("PK_ApiCredentials", x => x.ApiCredentialId);
				table.CheckConstraint("CK_ApiCredentials_DisplayName_Format", "length(\"DisplayName\") BETWEEN 1 AND 64\r\nAND \"DisplayName\" = trim(\"DisplayName\")");
				table.CheckConstraint("CK_ApiCredentials_Role_PrincipalRole", "\"Role\" BETWEEN 0 AND 3");
				table.ForeignKey(
					name: "FK_ApiCredentials_AspNetUsers_UserId",
					column: x => x.UserId,
					principalTable: "AspNetUsers",
					principalColumn: "Id",
					onDelete: ReferentialAction.Cascade);
			});

		migrationBuilder.CreateTable(
			name: "AspNetUserClaims",
			columns: table => new {
				Id = table.Column<int>(type: "INTEGER", nullable: false)
					.Annotation("Sqlite:Autoincrement", true),
				UserId = table.Column<Guid>(type: "TEXT", nullable: false),
				ClaimType = table.Column<string>(type: "TEXT", nullable: true),
				ClaimValue = table.Column<string>(type: "TEXT", nullable: true)
			},
			constraints: table => {
				table.PrimaryKey("PK_AspNetUserClaims", x => x.Id);
				table.ForeignKey(
					name: "FK_AspNetUserClaims_AspNetUsers_UserId",
					column: x => x.UserId,
					principalTable: "AspNetUsers",
					principalColumn: "Id",
					onDelete: ReferentialAction.Cascade);
			});

		migrationBuilder.CreateTable(
			name: "AspNetUserLogins",
			columns: table => new {
				LoginProvider = table.Column<string>(type: "TEXT", nullable: false),
				ProviderKey = table.Column<string>(type: "TEXT", nullable: false),
				ProviderDisplayName = table.Column<string>(type: "TEXT", nullable: true),
				UserId = table.Column<Guid>(type: "TEXT", nullable: false)
			},
			constraints: table => {
				table.PrimaryKey("PK_AspNetUserLogins", x => new { x.LoginProvider, x.ProviderKey });
				table.ForeignKey(
					name: "FK_AspNetUserLogins_AspNetUsers_UserId",
					column: x => x.UserId,
					principalTable: "AspNetUsers",
					principalColumn: "Id",
					onDelete: ReferentialAction.Cascade);
			});

		migrationBuilder.CreateTable(
			name: "AspNetUserRoles",
			columns: table => new {
				UserId = table.Column<Guid>(type: "TEXT", nullable: false),
				RoleId = table.Column<Guid>(type: "TEXT", nullable: false)
			},
			constraints: table => {
				table.PrimaryKey("PK_AspNetUserRoles", x => new { x.UserId, x.RoleId });
				table.ForeignKey(
					name: "FK_AspNetUserRoles_AspNetRoles_RoleId",
					column: x => x.RoleId,
					principalTable: "AspNetRoles",
					principalColumn: "Id",
					onDelete: ReferentialAction.Restrict);
				table.ForeignKey(
					name: "FK_AspNetUserRoles_AspNetUsers_UserId",
					column: x => x.UserId,
					principalTable: "AspNetUsers",
					principalColumn: "Id",
					onDelete: ReferentialAction.Cascade);
			});

		migrationBuilder.CreateTable(
			name: "AspNetUserTokens",
			columns: table => new {
				UserId = table.Column<Guid>(type: "TEXT", nullable: false),
				LoginProvider = table.Column<string>(type: "TEXT", nullable: false),
				Name = table.Column<string>(type: "TEXT", nullable: false),
				Value = table.Column<string>(type: "TEXT", nullable: true)
			},
			constraints: table => {
				table.PrimaryKey("PK_AspNetUserTokens", x => new { x.UserId, x.LoginProvider, x.Name });
				table.ForeignKey(
					name: "FK_AspNetUserTokens_AspNetUsers_UserId",
					column: x => x.UserId,
					principalTable: "AspNetUsers",
					principalColumn: "Id",
					onDelete: ReferentialAction.Cascade);
			});

		migrationBuilder.CreateTable(
			name: "DeviceUser",
			columns: table => new {
				AuthorizedDevicesDeviceId = table.Column<Guid>(type: "TEXT", nullable: false),
				AuthorizedUsersId = table.Column<Guid>(type: "TEXT", nullable: false)
			},
			constraints: table => {
				table.PrimaryKey("PK_DeviceUser", x => new { x.AuthorizedDevicesDeviceId, x.AuthorizedUsersId });
				table.ForeignKey(
					name: "FK_DeviceUser_AspNetUsers_AuthorizedUsersId",
					column: x => x.AuthorizedUsersId,
					principalTable: "AspNetUsers",
					principalColumn: "Id",
					onDelete: ReferentialAction.Cascade);
				table.ForeignKey(
					name: "FK_DeviceUser_Devices_AuthorizedDevicesDeviceId",
					column: x => x.AuthorizedDevicesDeviceId,
					principalTable: "Devices",
					principalColumn: "DeviceId",
					onDelete: ReferentialAction.Cascade);
			});

		migrationBuilder.CreateTable(
			name: "OnlineLogs",
			columns: table => new {
				OnlineLogId = table.Column<long>(type: "INTEGER", nullable: false)
					.Annotation("Sqlite:Autoincrement", true),
				LogTime = table.Column<DateTime>(type: "TEXT", nullable: false),
				ReportedAddresses = table.Column<string>(type: "TEXT", nullable: false),
				ReporterRemoteAddress = table.Column<string>(type: "TEXT", nullable: true),
				Message = table.Column<string>(type: "TEXT", nullable: true),
				SubmitterKind = table.Column<int>(type: "INTEGER", nullable: false),
				SubmittedByUserId = table.Column<Guid>(type: "TEXT", nullable: true),
				SubmittedByApiCredentialId = table.Column<Guid>(type: "TEXT", nullable: true),
				DeviceId = table.Column<Guid>(type: "TEXT", nullable: false)
			},
			constraints: table => {
				table.PrimaryKey("PK_OnlineLogs", x => x.OnlineLogId);
				table.CheckConstraint("CK_OnlineLogs_ReportedAddresses_JsonArrayShape", "json_valid(\"ReportedAddresses\")\r\nAND json_type(\"ReportedAddresses\") = 'array'\r\nAND json_array_length(\"ReportedAddresses\") > 0");
				table.CheckConstraint("CK_OnlineLogs_SubmitterKind_PrincipalKind", "\"SubmitterKind\" BETWEEN 0 AND 3");
				table.ForeignKey(
					name: "FK_OnlineLogs_ApiCredentials_SubmittedByApiCredentialId",
					column: x => x.SubmittedByApiCredentialId,
					principalTable: "ApiCredentials",
					principalColumn: "ApiCredentialId",
					onDelete: ReferentialAction.SetNull);
				table.ForeignKey(
					name: "FK_OnlineLogs_AspNetUsers_SubmittedByUserId",
					column: x => x.SubmittedByUserId,
					principalTable: "AspNetUsers",
					principalColumn: "Id",
					onDelete: ReferentialAction.SetNull);
				table.ForeignKey(
					name: "FK_OnlineLogs_Devices_DeviceId",
					column: x => x.DeviceId,
					principalTable: "Devices",
					principalColumn: "DeviceId",
					onDelete: ReferentialAction.Cascade);
			});

		migrationBuilder.CreateTable(
			name: "ApiCredentialDevice",
			columns: table => new {
				AuthorizedApiCredentialsApiCredentialId = table.Column<Guid>(type: "TEXT", nullable: false),
				AuthorizedDevicesDeviceId = table.Column<Guid>(type: "TEXT", nullable: false)
			},
			constraints: table => {
				table.PrimaryKey("PK_ApiCredentialDevice", x => new { x.AuthorizedApiCredentialsApiCredentialId, x.AuthorizedDevicesDeviceId });
				table.ForeignKey(
					name: "FK_ApiCredentialDevice_ApiCredentials_AuthorizedApiCredentialsApiCredentialId",
					column: x => x.AuthorizedApiCredentialsApiCredentialId,
					principalTable: "ApiCredentials",
					principalColumn: "ApiCredentialId",
					onDelete: ReferentialAction.Cascade);
				table.ForeignKey(
					name: "FK_ApiCredentialDevice_Devices_AuthorizedDevicesDeviceId",
					column: x => x.AuthorizedDevicesDeviceId,
					principalTable: "Devices",
					principalColumn: "DeviceId",
					onDelete: ReferentialAction.Cascade);
			});

		migrationBuilder.InsertData(
			table: "AspNetRoles",
			columns: new[] { "Id", "ConcurrencyStamp", "Name", "NormalizedName" },
			values: new object[,]
			{
				{ new Guid("0e132786-0e18-4cd1-bf41-cfdd18b12d90"), "0e132786-0e18-4cd1-bf41-cfdd18b12d90", "FullQuery", "FULLQUERY" },
				{ new Guid("3df54d97-ee56-47f1-a1c0-3044dbdb8e41"), "3df54d97-ee56-47f1-a1c0-3044dbdb8e41", "Administrator", "ADMINISTRATOR" },
				{ new Guid("5121009f-b5bd-4ec7-95ee-edb11bca4f92"), "5121009f-b5bd-4ec7-95ee-edb11bca4f92", "LimitedQuery", "LIMITEDQUERY" },
				{ new Guid("a8a0d700-c15d-487a-97c6-3359113d367f"), "a8a0d700-c15d-487a-97c6-3359113d367f", "DeviceManager", "DEVICEMANAGER" }
			});

		migrationBuilder.InsertData(
			table: "Settings",
			columns: new[] { "Key", "Value" },
			values: new object[] { "EntityAuthInfoVersion", "0" });

		migrationBuilder.CreateIndex(
			name: "IX_ApiCredentialDevice_AuthorizedDevicesDeviceId",
			table: "ApiCredentialDevice",
			column: "AuthorizedDevicesDeviceId");

		migrationBuilder.CreateIndex(
			name: "IX_ApiCredentials_UserId_DisplayName",
			table: "ApiCredentials",
			columns: new[] { "UserId", "DisplayName" },
			unique: true);

		migrationBuilder.CreateIndex(
			name: "IX_AspNetRoleClaims_RoleId",
			table: "AspNetRoleClaims",
			column: "RoleId");

		migrationBuilder.CreateIndex(
			name: "RoleNameIndex",
			table: "AspNetRoles",
			column: "NormalizedName",
			unique: true);

		migrationBuilder.CreateIndex(
			name: "IX_AspNetUserClaims_UserId",
			table: "AspNetUserClaims",
			column: "UserId");

		migrationBuilder.CreateIndex(
			name: "IX_AspNetUserLogins_UserId",
			table: "AspNetUserLogins",
			column: "UserId");

		migrationBuilder.CreateIndex(
			name: "IX_AspNetUserRoles_RoleId",
			table: "AspNetUserRoles",
			column: "RoleId");

		migrationBuilder.CreateIndex(
			name: "IX_AspNetUserRoles_UserId",
			table: "AspNetUserRoles",
			column: "UserId",
			unique: true);

		migrationBuilder.CreateIndex(
			name: "EmailIndex",
			table: "AspNetUsers",
			column: "NormalizedEmail");

		migrationBuilder.CreateIndex(
			name: "UserNameIndex",
			table: "AspNetUsers",
			column: "NormalizedUserName",
			unique: true);

		migrationBuilder.CreateIndex(
			name: "IX_Devices_LatestLogTime_NormalizedDeviceName",
			table: "Devices",
			columns: new[] { "LatestLogTime", "NormalizedDeviceName" },
			descending: new[] { true, false });

		migrationBuilder.CreateIndex(
			name: "IX_Devices_NormalizedDeviceName",
			table: "Devices",
			column: "NormalizedDeviceName",
			unique: true);

		migrationBuilder.CreateIndex(
			name: "IX_DeviceUser_AuthorizedUsersId",
			table: "DeviceUser",
			column: "AuthorizedUsersId");

		migrationBuilder.CreateIndex(
			name: "IX_OnlineLogs_DeviceId_LogTime",
			table: "OnlineLogs",
			columns: new[] { "DeviceId", "LogTime" });

		migrationBuilder.CreateIndex(
			name: "IX_OnlineLogs_DeviceId_OnlineLogId",
			table: "OnlineLogs",
			columns: new[] { "DeviceId", "OnlineLogId" });

		migrationBuilder.CreateIndex(
			name: "IX_OnlineLogs_LogTime",
			table: "OnlineLogs",
			column: "LogTime");

		migrationBuilder.CreateIndex(
			name: "IX_OnlineLogs_SubmittedByApiCredentialId",
			table: "OnlineLogs",
			column: "SubmittedByApiCredentialId");

		migrationBuilder.CreateIndex(
			name: "IX_OnlineLogs_SubmittedByUserId",
			table: "OnlineLogs",
			column: "SubmittedByUserId");

		CreateTriggers(migrationBuilder);
	}

	/// <inheritdoc />
	protected override void Down(MigrationBuilder migrationBuilder) {
		DropTriggers(migrationBuilder);

		migrationBuilder.DropTable(
			name: "AgentProviderConfigurations");

		migrationBuilder.DropTable(
			name: "ApiCredentialDevice");

		migrationBuilder.DropTable(
			name: "AspNetRoleClaims");

		migrationBuilder.DropTable(
			name: "AspNetUserClaims");

		migrationBuilder.DropTable(
			name: "AspNetUserLogins");

		migrationBuilder.DropTable(
			name: "AspNetUserRoles");

		migrationBuilder.DropTable(
			name: "AspNetUserTokens");

		migrationBuilder.DropTable(
			name: "DeviceUser");

		migrationBuilder.DropTable(
			name: "OnlineLogs");

		migrationBuilder.DropTable(
			name: "Settings");

		migrationBuilder.DropTable(
			name: "ApiCredentials");

		migrationBuilder.DropTable(
			name: "AspNetRoles");

		migrationBuilder.DropTable(
			name: "Devices");

		migrationBuilder.DropTable(
			name: "AspNetUsers");
	}
}