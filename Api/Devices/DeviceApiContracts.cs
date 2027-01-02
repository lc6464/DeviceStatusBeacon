namespace DeviceStatusBeacon.Api.Devices;

/// <summary>
/// 设备列表 API 响应。
/// </summary>
/// <param name="Pagination">分页数据</param>
/// <param name="Devices">设备摘要列表</param>
public sealed record DeviceListApiResponse(
	PaginationData Pagination,
	IReadOnlyCollection<DeviceSummary> Devices
) {
	/// <summary>
	/// 从设备列表数据创建 API 响应。
	/// </summary>
	/// <param name="data">设备列表数据</param>
	/// <returns>设备列表 API 响应</returns>
	public static DeviceListApiResponse FromData(DeviceListData data) =>
		new(data.Pagination, data.Devices);
}