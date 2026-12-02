/**
 * Panels that render the results webview, so extension commands (such as
 * the results grid's context menu) can reach the one the user is working in.
 */
import * as vscode from "vscode";

const panels = new Set<vscode.WebviewPanel>();

export function trackResultsPanel(panel: vscode.WebviewPanel): void {
  panels.add(panel);
  panel.onDidDispose(() => panels.delete(panel));
}

/** Post a message to the focused results panel, if any. */
export function postToActiveResultsPanel(message: unknown): boolean {
  for (const panel of panels) {
    if (panel.active) {
      panel.webview.postMessage(message);
      return true;
    }
  }
  return false;
}

/**
 * `data-l10n` attribute carrying VS Code's translations into the results
 * webview (read by src/webview/l10n.ts). Empty for English.
 */
export function webviewL10nAttribute(): string {
  const json = JSON.stringify(vscode.l10n.bundle ?? {});
  const escaped = json
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
  return `data-l10n="${escaped}"`;
}
