import { showConfirmDialog } from "../components/confirm-dialog.js";
import { getErrorMessage, hasContentType, readProblemMessage } from "../components/problem-details.js";

const exportButton = /** @type {HTMLButtonElement} */ (document.getElementById("export-list"));
exportButton.addEventListener("click", exportList);

/**
 * 确认导出条目数并按当前列表的筛选条件下载 CSV 文件
 * @returns {Promise<void>} 导出操作完成
 */
async function exportList() {
    const { listName, maxCount } = exportButton.dataset;
    const { confirmed, inputValue } = await showConfirmDialog({
        title: `导出${listName}`,
        message: "按已应用的筛选条件，从列表第一条开始导出为 CSV 文件，符合条件的条目不足时，按实际数量导出。",
        confirmButtonText: "导出",
        input: {
            label: `导出条目数`,
            attributes: { type: "number", min: 1, max: maxCount, required: true, placeholder: `最大不超过 ${maxCount}` },
        }
    });
    if (!confirmed) {
        return;
    }

    // 将输入的数量转换为十进制整数字符串，追加到页面生成的导出地址
    const url = new URL(exportButton.value, document.baseURI);
    url.searchParams.set("count", String(Number(inputValue)));
    exportButton.disabled = true;
    try {
        const response = await fetch(url, { headers: { Accept: "text/csv" } });
        if (!response.ok || !hasContentType(response, "text/csv")) {
            throw new Error(await readProblemMessage(response, "未能导出列表。"));
        }

        // 使用临时对象地址下载 CSV 文件，在浏览器开始处理下载后释放地址
        const link = document.createElement("a");
        link.href = URL.createObjectURL(await response.blob());
        link.download = `${listName}.csv`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 0);
    } catch (error) {
        await showConfirmDialog({
            title: "导出失败",
            message: getErrorMessage(error, "未能导出列表。"),
            hideCancel: true
        });
    } finally {
        exportButton.disabled = false;
    }
}