/**
 * 'requestCrossCounts' message of the results grid (Columns panel, "Cross
 * with"): shared by the query results panels and the data file viewers.
 */
import type * as vscode from "vscode";
import type { getDuckDBService } from "./duckdb";

export interface CrossCountsRequest {
  cacheId: string;
  groupColumn: string;
  itemColumn: string;
  whereClause?: string;
}

export async function handleCrossCountsRequest(
  webview: vscode.Webview,
  message: CrossCountsRequest,
  db: ReturnType<typeof getDuckDBService>
): Promise<void> {
  const { cacheId, groupColumn, itemColumn, whereClause } = message;
  try {
    const data = await db.getCacheCrossCounts(cacheId, groupColumn, itemColumn, whereClause);
    webview.postMessage({ type: "crossCounts", cacheId, groupColumn, itemColumn, data });
  } catch (error) {
    console.error("🦆 Failed to compute cross counts:", error);
    webview.postMessage({
      type: "crossCounts",
      cacheId,
      groupColumn,
      itemColumn,
      data: null,
      error: String(error),
    });
  }
}

/**
 * 'requestFileCrossCounts' message of the schema overview: "Cross with"
 * on the source itself (file, Excel sheet or table), without filters.
 */
export async function handleFileCrossCountsRequest(
  webview: vscode.Webview,
  message: { groupColumn: string; itemColumn: string },
  source: { getCrossCounts(groupColumn: string, itemColumn: string): Promise<unknown> }
): Promise<void> {
  const { groupColumn, itemColumn } = message;
  try {
    const data = await source.getCrossCounts(groupColumn, itemColumn);
    webview.postMessage({ type: "fileCrossCounts", groupColumn, itemColumn, data });
  } catch (error) {
    console.error("🦆 Failed to compute cross counts:", error);
    webview.postMessage({ type: "fileCrossCounts", groupColumn, itemColumn, data: null, error: String(error) });
  }
}
