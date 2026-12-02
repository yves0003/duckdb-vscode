/**
 * Webview translations.
 *
 * The extension puts `vscode.l10n.bundle` (the strings for VS Code's display
 * language) in the page's `data-l10n` attribute; it is empty for English.
 * Messages are keyed by their English text, like `vscode.l10n.t`, so both
 * sides share one l10n/bundle.l10n.*.json file.
 */
type Bundle = Record<string, string | { message: string }>;

function readBundle(): Bundle {
  try {
    return JSON.parse(document.body.dataset.l10n || '{}') as Bundle;
  } catch {
    return {};
  }
}

const bundle = readBundle();

export const l10n = {
  /** Translate `message`, replacing `{0}`, `{1}`… with `args`. */
  t(message: string, ...args: Array<string | number | boolean>): string {
    const entry = bundle[message];
    const text = typeof entry === 'string' ? entry : entry?.message ?? message;
    return text.replace(/\{(\d+)\}/g, (match, index) =>
      Number(index) < args.length ? String(args[Number(index)]) : match
    );
  },
};
