using System.Security.Claims;
using System.Text.Json;

namespace DeviceStatusBeacon.Api;

/// <summary>
/// 智能分析内部 API 处理方法
/// </summary>
internal static class AgentApiHandlers {
	/// <summary>
	/// 获取当前账号的模型配置
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="agentService">智能分析服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>不含密钥的配置或配置不存在的错误响应</returns>
	public static async Task<IResult> GetProviderAsync(
		HttpContext context,
		AgentService agentService,
		CancellationToken cancellationToken) {
		var provider = await agentService.GetProviderInfoAsync(context.User, cancellationToken);
		return provider is null
			? ApiProblemResults.CreateProblem(context, StatusCodes.Status404NotFound, "模型配置不存在", "当前账号尚未保存模型配置。")
			: Results.Ok(provider);
	}

	/// <summary>
	/// 将模型配置保存到当前账号
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="settings">完整模型配置</param>
	/// <param name="agentService">智能分析服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>保存后的接口地址和模型名称</returns>
	public static async Task<IResult> SaveProviderAsync(
		ClaimsPrincipal principal,
		AgentProviderSettings settings,
		AgentService agentService,
		CancellationToken cancellationToken) {
		var (provider, created) = await agentService.SetProviderAsync(principal, settings, cancellationToken);
		return created ? Results.CreatedAtRoute("GetAgentProvider", value: provider) : Results.Ok(provider);
	}

	/// <summary>
	/// 删除当前账号的模型配置
	/// </summary>
	/// <param name="principal">当前登录主体</param>
	/// <param name="agentService">智能分析服务</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>删除完成后的空响应</returns>
	public static async Task<IResult> DeleteProviderAsync(
		ClaimsPrincipal principal,
		AgentService agentService,
		CancellationToken cancellationToken) {
		await agentService.DeleteProviderAsync(principal, cancellationToken);
		return Results.NoContent();
	}

	/// <summary>
	/// 接收用户问题并按行返回本轮对话事件
	/// </summary>
	/// <param name="context">当前 HTTP 上下文</param>
	/// <param name="agentService">智能分析服务</param>
	/// <param name="loggerFactory">日志工厂</param>
	/// <param name="cancellationToken">请求取消令牌</param>
	/// <returns>对话事件流或统一错误响应</returns>
	public static async Task<IResult> ChatAsync(
		HttpContext context,
		AgentService agentService,
		ILoggerFactory loggerFactory,
		CancellationToken cancellationToken) {
		// 在读取历史消息前记录接收时间，页面和模型使用同一个时间值
		var receivedAt = DateTimeOffset.UtcNow;
		AgentChatRequest? request;
		try {
			if (!context.Request.HasJsonContentType()) {
				return ApiProblemResults.CreateProblem(context, StatusCodes.Status415UnsupportedMediaType,
					"请求内容类型不受支持", "请使用 application/json 提交请求。");
			}

			request = await context.Request.ReadFromJsonAsync<AgentChatRequest>(cancellationToken);
		} catch (JsonException) {
			return ApiProblemResults.CreateProblem(context, StatusCodes.Status400BadRequest,
				"对话请求无效", "请检查对话请求的 JSON 格式。");
		}

		if (request is null) {
			return ApiProblemResults.CreateProblem(context, StatusCodes.Status400BadRequest,
				"对话请求无效", "请求体不能为空。");
		}

		string error;
		try {
			var result = await agentService.ChatAsync(
				context.User,
				request,
				receivedAt,
				(type, payload, token) => WriteEventAsync(context.Response, type, payload, token),
				cancellationToken);

			// 通过结束事件返回包含用户问题的完整对话，供前端一次性保存本轮消息
			await WriteEventAsync(context.Response, "done", result, cancellationToken);
			return Results.Empty;
		} catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) {
			return Results.Empty;
		} catch (OperationCanceledException) {
			error = "本轮分析超时，请稍后重试。";
		} catch (ServiceException e) {
			if (!context.Response.HasStarted) {
				return ApiProblemResults.FromServiceException(context, e);
			}
			error = e.Message;
		} catch (HttpRequestException) {
			error = "模型接口请求失败或响应过大，请检查接口地址和服务状态。";
		} catch (JsonException) {
			error = "模型接口未返回有效的 JSON 数据。";
		} catch (Exception e) {
			loggerFactory.CreateLogger(nameof(AgentApiHandlers)).LogError(e, "智能分析失败");
			error = "智能分析失败，请稍后重试。";
		}

		// 响应开始后通过错误事件结束本轮，断开的连接无需继续写入
		if (!cancellationToken.IsCancellationRequested) {
			await WriteEventAsync(context.Response, "error", new { message = error }, cancellationToken);
		}
		return Results.Empty;
	}

	/// <summary>
	/// 写入并刷新一条 NDJSON 事件
	/// </summary>
	/// <param name="response">当前 HTTP 响应</param>
	/// <param name="type">事件类型</param>
	/// <param name="payload">事件数据</param>
	/// <param name="cancellationToken">取消令牌</param>
	/// <returns>事件写入任务</returns>
	private static async Task WriteEventAsync(HttpResponse response, string type, object payload, CancellationToken cancellationToken) {
		if (!response.HasStarted) {
			response.ContentType = "application/x-ndjson; charset=utf-8";
		}

		// 写入事件 JSON 并在追加换行前释放写入器
		// 释放写入器将剩余数据提交到响应缓冲区，追加换行后统一刷新响应
		using (Utf8JsonWriter writer = new(response.BodyWriter)) {
			JsonSerializer.Serialize(writer, new { type, payload }, JsonSerializerOptions.Web);
		}

		response.BodyWriter.GetSpan(1)[0] = (byte)'\n';
		response.BodyWriter.Advance(1);
		await response.BodyWriter.FlushAsync(cancellationToken);
	}
}