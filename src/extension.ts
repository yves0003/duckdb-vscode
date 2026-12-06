//comment
import * as vscode from "vscode";
import * as path from "path";
import {
  getDuckDBService,
  disposeDuckDBService,
  buildSummarizeSql,
  buildSummarizeFileSql,
  buildQueryFileSql,
  DuckDBQueryError,
  DuckDBError,
  getStatementType,
} from "./services/duckdb";
import {
  showResultsPanel,
  disposeAllPanels,
  getActiveResultsSourceUri,
  getActiveResultsQueries,
} from "./services/webviewService";
import {
  DatabaseExplorer,
  ExplorerNode,
  getTableDefinition,
  getViewDefinition,
} from "./explorer/DatabaseExplorer";
import { HistoryExplorer, HistoryNode } from "./explorer/HistoryExplorer";
import {
  ExtensionsExplorer,
  ExtensionNode,
} from "./explorer/ExtensionsExplorer";
import { getHistoryService } from "./services/historyService";
import { GRID_SETTINGS, gridSettings, postToActiveResultsPanel, postToAllResultsPanels } from "./services/resultsPanels";
import {
  registerSqlCodeLens,
  SqlCodeLensProvider,
  setGetCurrentDatabase,
  setGetCachedResultsForDoc,
  parseSqlStatements,
} from "./providers/SqlCodeLensProvider";
import {
  ResultDocumentProvider,
  RESULTS_SCHEME,
} from "./providers/ResultDocumentProvider";
import {
  cacheResult,
  getCachedResult,
  getCachedResultsForDoc,
} from "./services/resultCacheService";
import {
  switchDatabase,
  detachDatabase,
  attachDatabase,
  setDefaultDatabase,
  removeDatabaseFromSettings,
  removeExtensionFromAutoLoad,
  addDatabaseToSettings,
  addExtensionToAutoLoad,
  getAutoLoadExtensions,
  migrateExtensionsSetting,
  getCurrentDatabase,
  DatabaseConfig as ManagerDatabaseConfig,
  getCombinedDatabases,
  buildDescribeSql,
  attachDatabaseAndUse,
  attachMemoryDatabase,
  createSchema,
  dropObject,
  runManualSql,
  buildSelectTopSql,
  buildNewTableBoilerplate,
  buildNewViewBoilerplate,
  getWorkspaceConfig,
  updateDatabaseAttachedState,
  updateDatabaseReadOnlyState,
  getConfiguredDatabases,
  addIgnoredSchema,
  getIgnoredSchemas,
  getSchemas,
  getTables,
  getAttachedDatabases,
} from "./services/databaseManager";
import { getAutocompleteSuggestions } from "./services/autocompleteService";
import {
  installAndLoadExtension,
  isExtensionLoaded,
  getLoadedExtensions as getLoadedExtensionsFromService,
  COMMON_EXTENSIONS,
} from "./services/extensionsService";
import { registerSqlFormatter } from "./providers/SqlFormattingProvider";
import {
  DataFileEditorProvider,
  syncEditorAssociations,
} from "./providers/DataFileEditorProvider";
import {
  TableEditorProvider,
  TableFileSystemProvider,
  buildTableUri,
} from "./providers/TableEditorProvider";
import {
  showExecutionDecorations,
  showErrorDecoration,
  showLoadingDecoration,
  clearLoadingDecoration,
  mapStatementsToLines,
  disposeDecorations,
} from "./services/inlineDecorationService";

// Current database state
let currentDatabase = "memory";
let statusBarItem: vscode.StatusBarItem;
let codeLensProvider: SqlCodeLensProvider | undefined;

// Diagnostic collection for SQL errors
let diagnosticCollection: vscode.DiagnosticCollection;

/**
 * Show a DuckDB error as a VS Code diagnostic (inline error in editor)
 */
function showErrorDiagnostic(
  document: vscode.TextDocument,
  error: DuckDBError,
  sqlStartOffset: number = 0,
): void {
  // Clear previous diagnostics for this document
  diagnosticCollection.delete(document.uri);

  // Determine the error range
  let range: vscode.Range;

  if (error.line !== undefined && error.column !== undefined) {
    // We have line and column info - use it
    const line = Math.max(0, error.line - 1); // Convert 1-indexed to 0-indexed
    const column = Math.max(0, error.column);

    // Get the line text to determine end column
    const lineText = document.lineAt(
      Math.min(line, document.lineCount - 1),
    ).text;
    const endColumn = Math.min(column + 20, lineText.length); // Highlight up to 20 chars or end of line

    range = new vscode.Range(line, column, line, endColumn);
  } else if (error.position !== undefined) {
    // We have character offset - convert to position
    const pos = document.positionAt(sqlStartOffset + error.position);
    const endPos = document.positionAt(sqlStartOffset + error.position + 10);
    range = new vscode.Range(pos, endPos);
  } else {
    // No location info - highlight first line
    range = new vscode.Range(0, 0, 0, 100);
  }

  // Create the diagnostic
  const diagnostic = new vscode.Diagnostic(
    range,
    error.message,
    vscode.DiagnosticSeverity.Error,
  );
  diagnostic.source = `DuckDB (${error.type})`;

  // Add code for specific error subtypes
  if (error.subtype) {
    diagnostic.code = error.subtype;
  }

  diagnosticCollection.set(document.uri, [diagnostic]);
}

/**
 * Clear diagnostics for a document
 */
function clearDiagnostics(document: vscode.TextDocument): void {
  diagnosticCollection.delete(document.uri);
}

// ============================================================================
// Shared helpers for inline execution feedback
// ============================================================================

/**
 * Show inline success decorations for non-result (DDL/DML) statements.
 */
function showSuccessDecorations(
  editor: vscode.TextEditor,
  sql: string,
  sqlStartOffset: number,
  statements: Array<{
    meta: { sql: string; executionTime: number; hasResults: boolean };
  }>,
): void {
  const nonResultStmts = statements.filter((s) => !s.meta.hasResults);
  if (nonResultStmts.length === 0) {
    return;
  }
  const decorationResults = mapStatementsToLines(
    sql,
    sqlStartOffset,
    nonResultStmts,
    editor.document,
  );
  showExecutionDecorations(editor, decorationResults);
}

/**
 * Compute the editor line for a DuckDB error, using the best available info.
 */
function computeErrorLine(
  errInfo: DuckDBError,
  document: vscode.TextDocument,
  sqlStartOffset: number,
  fallbackLine: number,
): number {
  if (errInfo.line !== undefined) {
    return Math.max(0, errInfo.line - 1); // 1-indexed → 0-indexed
  }
  if (errInfo.position !== undefined) {
    return document.positionAt(sqlStartOffset + errInfo.position).line;
  }
  return fallbackLine;
}

/**
 * Handle a DuckDBQueryError: show diagnostic, notification, inline error
 * decoration, and success decorations for any partially completed statements.
 */
function handleDuckDBError(
  error: DuckDBQueryError,
  editor: vscode.TextEditor,
  sql: string,
  sqlStartOffset: number,
  fallbackLine: number,
): void {
  const errInfo = error.duckdbError;

  showErrorDiagnostic(editor.document, errInfo, sqlStartOffset);
  vscode.window.showErrorMessage(
    vscode.l10n.t("DuckDB {0} Error: {1}", errInfo.type, errInfo.message),
  );

  // Inline error decoration
  const errorLine = computeErrorLine(
    errInfo,
    editor.document,
    sqlStartOffset,
    fallbackLine,
  );
  showErrorDecoration(editor, errorLine, errInfo.type, errInfo.message);

  // Success decorations for statements that completed before the error
  if (error.partialResults) {
    showSuccessDecorations(
      editor,
      sql,
      sqlStartOffset,
      error.partialResults.statements,
    );
  }
}

export async function activate(context: vscode.ExtensionContext) {
  console.log("🦆 DuckDB extension is now active!");

  // Create diagnostic collection for SQL errors
  diagnosticCollection = vscode.languages.createDiagnosticCollection("f4dataprqt");
  context.subscriptions.push(diagnosticCollection);

  // Initialize DuckDB on activation
  const db = getDuckDBService();
  try {
    const duckdbConfig = vscode.workspace.getConfiguration("f4dataprqt");
    const memoryLimit = duckdbConfig.get<string>("memoryLimit", "1.5GB");
    const maxTempDirectorySize = duckdbConfig.get<string>(
      "maxTempDirectorySize",
      "15GB",
    );
    const tempDirectory =
      duckdbConfig.get<string>("tempDirectory", "") || undefined;
    await db.initialize({ memoryLimit, maxTempDirectorySize, tempDirectory });

    // Change process working directory to workspace root
    // This affects DuckDB's file path autocomplete
    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (workspaceRoot) {
      console.log("🦆 Changing working directory to:", workspaceRoot);
      process.chdir(workspaceRoot);
    }

    // Load autocomplete extension (required for SQL completions)
    await installAndLoadExtension((sql) => db.run(sql), "autocomplete");
    // Migrate legacy setting name if needed
    await migrateExtensionsSetting();
    // Auto-load extensions from workspace settings
    await autoLoadExtensions(db);
    // Auto-attach is kicked off further down (fire-and-forget) once the
    // explorer/status bar exist, so a stuck remote ATTACH can't block
    // activation or file-viewer previews.

    // Initialize query history (optional persistence)
    const historyService = getHistoryService();
    await historyService.initialize(async (dbPath: string) => {
      // Create a separate DuckDB connection for history persistence
      const { DuckDBInstance } = await import("@duckdb/node-api");
      const historyInstance = await DuckDBInstance.create(dbPath);
      const historyConn = await historyInstance.connect();
      return {
        query: async (sql: string) => {
          const reader = await historyConn.runAndReadAll(sql);
          return { rows: reader.getRowObjectsJS() };
        },
        run: async (sql: string) => {
          await historyConn.run(sql);
        },
      };
    });
  } catch (error) {
    vscode.window.showErrorMessage(vscode.l10n.t("Failed to initialize DuckDB: {0}", String(error)));
  }

  // Create status bar item (right side, low priority = far right)
  statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    50,
  );
  statusBarItem.command = "f4dataprqt.selectDatabase";
  updateStatusBar();
  statusBarItem.show();
  context.subscriptions.push(statusBarItem);

  // Get settings
  const getPageSize = () =>
    vscode.workspace.getConfiguration("f4dataprqt").get<number>("pageSize", 500);
  const getMaxCopyRows = () =>
    vscode.workspace
      .getConfiguration("f4dataprqt")
      .get<number>("maxCopyRows", 50000);
  const getDefaultRowLimit = () =>
    vscode.workspace
      .getConfiguration("f4dataprqt")
      .get<number>("explorer.defaultRowLimit", 1000);

  // Register Execute Query command
  const executeCmd = vscode.commands.registerCommand(
    "f4dataprqt.executeQuery",
    async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        vscode.window.showWarningMessage(vscode.l10n.t("No active editor"));
        return;
      }

      const selection = editor.selection;
      const sql = selection.isEmpty
        ? editor.document.getText()
        : editor.document.getText(selection);

      if (!sql.trim()) {
        vscode.window.showWarningMessage(vscode.l10n.t("No SQL to execute"));
        return;
      }

      const startTime = Date.now();
      const pageSize = getPageSize();

      // Clear previous diagnostics before executing
      clearDiagnostics(editor.document);

      // Calculate SQL offset if using selection
      const sqlStartOffset = selection.isEmpty
        ? 0
        : editor.document.offsetAt(selection.start);

      // Show loading indicator
      const loadingLine = selection.isEmpty ? 0 : editor.selection.start.line;
      const docUri = editor.document.uri.toString();
      showLoadingDecoration(editor, [loadingLine]);
      codeLensProvider?.setRunningAll(docUri);

      try {
        const result = await db.executeQuery(sql, pageSize);
        clearLoadingDecoration();
        codeLensProvider?.clearRunningAll(docUri);

        const sourceId = docUri;
        showResultsPanel(result, context, sourceId, pageSize, getMaxCopyRows());
        showSuccessDecorations(editor, sql, sqlStartOffset, result.statements);

        // Cache results for peek preview
        cacheStatementsForPeek(
          editor.document,
          sql,
          sqlStartOffset,
          result.statements,
        );
        codeLensProvider?.refresh();

        // Record in history - use totals from all statements
        const dbName = await getCurrentDatabase(async (s) => ({
          rows: await db.query(s),
        }));
        const lastStmt = result.statements[result.statements.length - 1];
        const totalRows = result.statements.reduce(
          (sum, s) => sum + s.meta.totalRows,
          0,
        );
        const totalCols = lastStmt?.meta.columns.length || 0;
        await getHistoryService().addEntry({
          sql,
          executedAt: new Date(),
          durationMs: result.totalExecutionTime,
          rowCount: totalRows,
          columnCount: totalCols,
          error: null,
          databaseName: dbName,
          sourceFile: sourceId,
        });

        // Refresh database list in case ATTACH was run
        updateStatusBar();

        // Auto-refresh explorer if any statement was DDL/DML (CREATE, DROP, ALTER, INSERT, etc.)
        const hasSchemaChange = result.statements.some(
          (s) => getStatementType(s.meta.sql) === "command",
        );
        if (hasSchemaChange) {
          databaseExplorer.refresh();
        }
      } catch (error) {
        clearLoadingDecoration();
        codeLensProvider?.clearRunningAll(docUri);

        // Record failed query in history
        const dbName = await getCurrentDatabase(async (s) => ({
          rows: await db.query(s),
        })).catch(() => currentDatabase);
        await getHistoryService().addEntry({
          sql,
          executedAt: new Date(),
          durationMs: Date.now() - startTime,
          rowCount: null,
          columnCount: null,
          error: String(error),
          databaseName: dbName,
          sourceFile: editor.document.uri.toString(),
        });

        if (error instanceof DuckDBQueryError) {
          const fallbackLine = editor.selection.isEmpty
            ? 0
            : editor.selection.start.line;
          handleDuckDBError(error, editor, sql, sqlStartOffset, fallbackLine);
        } else {
          console.log("🦆 Non-DuckDB Error:", error);
          vscode.window.showErrorMessage(`${error}`);
        }
      }
    },
  );

  // Register Run Statement command (from CodeLens)
  const runStatementCmd = vscode.commands.registerCommand(
    "f4dataprqt.runStatement",
    async (uri: vscode.Uri, startOffset: number, endOffset: number) => {
      // Find the document
      const document = await vscode.workspace.openTextDocument(uri);
      const sql = document.getText().slice(startOffset, endOffset).trim();

      if (!sql) {
        vscode.window.showWarningMessage(vscode.l10n.t("No SQL to execute"));
        return;
      }

      // Clear previous diagnostics
      clearDiagnostics(document);

      const startTime = Date.now();
      const pageSize = getPageSize();
      const docUri = uri.toString();

      // Show loading indicator on the statement's first line
      const loadingLine = document.positionAt(startOffset).line;
      const activeEditorForLoading = vscode.window.activeTextEditor;
      if (
        activeEditorForLoading &&
        activeEditorForLoading.document.uri.toString() === docUri
      ) {
        showLoadingDecoration(activeEditorForLoading, [loadingLine]);
      }
      codeLensProvider?.setRunning(docUri, startOffset);

      try {
        const result = await db.executeQuery(sql, pageSize);
        clearLoadingDecoration();
        codeLensProvider?.clearRunning(docUri, startOffset);

        const sourceId = docUri;
        showResultsPanel(result, context, sourceId, pageSize, getMaxCopyRows());

        // Show inline decorations for non-result statements (DDL/DML)
        const activeEditor = vscode.window.activeTextEditor;
        if (activeEditor && activeEditor.document.uri.toString() === docUri) {
          showSuccessDecorations(
            activeEditor,
            sql,
            startOffset,
            result.statements,
          );
        }

        // Cache results for peek preview
        cacheStatementsForPeek(document, sql, startOffset, result.statements);
        codeLensProvider?.refresh();

        // Record in history
        const dbName = await getCurrentDatabase(async (s) => ({
          rows: await db.query(s),
        }));
        const lastStmt = result.statements[result.statements.length - 1];
        const totalRows = result.statements.reduce(
          (sum, s) => sum + s.meta.totalRows,
          0,
        );
        await getHistoryService().addEntry({
          sql,
          executedAt: new Date(),
          durationMs: result.totalExecutionTime,
          rowCount: totalRows,
          columnCount: lastStmt?.meta.columns.length || 0,
          error: null,
          databaseName: dbName,
          sourceFile: docUri,
        });

        updateStatusBar();

        // Auto-refresh explorer if any statement was DDL/DML
        const hasSchemaChange = result.statements.some(
          (s) => getStatementType(s.meta.sql) === "command",
        );
        if (hasSchemaChange) {
          databaseExplorer.refresh();
        }
      } catch (error) {
        clearLoadingDecoration();
        codeLensProvider?.clearRunning(docUri, startOffset);

        const dbName = await getCurrentDatabase(async (s) => ({
          rows: await db.query(s),
        })).catch(() => currentDatabase);
        await getHistoryService().addEntry({
          sql,
          executedAt: new Date(),
          durationMs: Date.now() - startTime,
          rowCount: 0,
          columnCount: 0,
          error: String(error),
          databaseName: dbName,
          sourceFile: docUri,
        });

        if (error instanceof DuckDBQueryError) {
          const activeEditor = vscode.window.activeTextEditor;
          if (activeEditor && activeEditor.document.uri.toString() === docUri) {
            const fallbackLine = document.positionAt(startOffset).line;
            handleDuckDBError(
              error,
              activeEditor,
              sql,
              startOffset,
              fallbackLine,
            );
          } else {
            // No matching editor — still show diagnostic + notification
            showErrorDiagnostic(document, error.duckdbError, startOffset);
            vscode.window.showErrorMessage(
              vscode.l10n.t("DuckDB {0} Error: {1}", error.duckdbError.type, error.duckdbError.message),
            );
          }
        } else {
          console.log("🦆 Non-DuckDB Error (statement):", error);
          vscode.window.showErrorMessage(`${error}`);
        }
      }
    },
  );

  // Register Run Statement at Cursor command (keybinding: Cmd+Shift+Enter)
  const runStatementAtCursorCmd = vscode.commands.registerCommand(
    "f4dataprqt.runStatementAtCursor",
    async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.document.languageId !== "sql") {
        vscode.window.showWarningMessage(
          vscode.l10n.t("No active SQL editor. Open a .sql file first."),
        );
        return;
      }

      const document = editor.document;
      const text = document.getText();
      const statements = parseSqlStatements(text);

      if (statements.length === 0) {
        vscode.window.showWarningMessage(vscode.l10n.t("No SQL statements found in file"));
        return;
      }

      // Find the statement that contains the cursor
      const cursorOffset = document.offsetAt(editor.selection.active);
      let target = statements[0]; // fallback to first

      for (const stmt of statements) {
        // Use a generous range: from statement start to its end (including trailing whitespace up to next statement)
        if (
          cursorOffset >= stmt.startOffset &&
          cursorOffset <= stmt.endOffset
        ) {
          target = stmt;
          break;
        }
        // If cursor is between statements (in whitespace after semicolon), pick the previous one
        if (stmt.endOffset < cursorOffset) {
          target = stmt;
        }
      }

      // Delegate to the existing runStatement command
      await vscode.commands.executeCommand(
        "f4dataprqt.runStatement",
        document.uri,
        target.startOffset,
        target.endOffset,
      );
    },
  );

  // ── Peek state ─────────────────────────────────────────────────────
  /** Tracks which document + line has the active peek */
  let activePeekDocUri: string | undefined;
  let activePeekLine: number | undefined;

  // ── Live Peek state ──────────────────────────────────────────────────
  let livePeekTimer: ReturnType<typeof setTimeout> | undefined;
  let livePeekDisposable: vscode.Disposable | undefined;
  let livePeekDocUri: string | undefined;
  const getLivePeekDebounceMs = () =>
    vscode.workspace
      .getConfiguration("f4dataprqt")
      .get<number>("peekResults.debounceMs", 600);

  // ── HTTP safety guard state ───────────────────────────────────────────
  let httpWarningShown = false;
  let httpBypassCheck = false;
  /** Cache the cache_httpfs loaded state (refreshed once per peek session) */
  let cacheHttpfsLoaded: boolean | undefined;

  /**
   * Check if SQL contains remote HTTP/S3/cloud URLs that would trigger
   * network requests on every execution.
   */
  function sqlContainsRemoteSource(sql: string): boolean {
    return /https?:\/\/|s3:\/\/|s3a:\/\/|s3n:\/\/|gcs:\/\/|gs:\/\/|az:\/\/|abfss:\/\//i.test(
      sql,
    );
  }

  /**
   * Check if cache_httpfs is loaded (with session-level caching).
   */
  async function isCacheHttpfsLoaded(): Promise<boolean> {
    if (cacheHttpfsLoaded !== undefined) {
      return cacheHttpfsLoaded;
    }
    try {
      cacheHttpfsLoaded = await isExtensionLoaded(
        (sql) => db.query(sql),
        "cache_httpfs",
      );
    } catch {
      cacheHttpfsLoaded = false;
    }
    return cacheHttpfsLoaded;
  }

  /**
   * Show a one-time notification recommending cache_httpfs for HTTP queries.
   * Returns true if the user chose to continue anyway.
   */
  async function showHttpCacheWarning(): Promise<boolean> {
    if (httpWarningShown) {
      return httpBypassCheck;
    }
    httpWarningShown = true;

    const install = vscode.l10n.t("Install cache_httpfs");
    const continueAnyway = vscode.l10n.t("Continue Anyway");
    const choice = await vscode.window.showWarningMessage(
      vscode.l10n.t(
        "Live preview paused: queries with HTTP/S3 sources can cause rate limiting without caching. Install the cache_httpfs extension to cache HTTP responses locally.",
      ),
      install,
      continueAnyway,
    );

    if (choice === install) {
      try {
        await installAndLoadExtension((sql) => db.run(sql), "cache_httpfs");
        await addExtensionToAutoLoad("cache_httpfs");
        cacheHttpfsLoaded = true;
        vscode.window.showInformationMessage(
          vscode.l10n.t("cache_httpfs installed, loaded, and added to auto-load."),
        );
        return true;
      } catch (error) {
        vscode.window.showErrorMessage(
          vscode.l10n.t("Failed to install cache_httpfs: {0}", String(error)),
        );
        return false;
      }
    } else if (choice === continueAnyway) {
      httpBypassCheck = true;
      return true;
    }

    return false;
  }

  /**
   * Execute a statement and push the result into the active peek slot.
   * Always uses the same stable virtual URI so the peek view can be
   * refreshed in-place even when the statement offset changes.
   */
  async function executeAndPeek(
    uri: vscode.Uri,
    startOffset: number,
    endOffset: number,
  ): Promise<vscode.Uri | undefined> {
    const docUri = uri.toString();
    const document = await vscode.workspace.openTextDocument(uri);
    const sql = document.getText().slice(startOffset, endOffset).trim();
    if (!sql) {
      return undefined;
    }

    try {
      const pageSize = getPageSize();
      const result = await db.executeQuery(sql, pageSize);

      if (result.statements.length > 0) {
        const stmt = result.statements[0];
        // Also keep in the per-statement cache (for CodeLens indicators)
        cacheResult(docUri, startOffset, stmt.meta, stmt.page);
        const cached = getCachedResult(docUri, startOffset);
        if (cached) {
          return resultDocProvider.setActivePeekResult(cached);
        }
      }
    } catch (error) {
      return resultDocProvider.setActivePeekError(String(error));
    }

    return undefined;
  }

  /**
   * Start live peek mode — watches for document changes and auto-refreshes.
   */
  function startLivePeek(uri: vscode.Uri): void {
    stopLivePeek(); // Clean up any previous session
    livePeekDocUri = uri.toString();

    livePeekDisposable = vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.toString() !== livePeekDocUri) {
        return;
      }
      if (e.contentChanges.length === 0) {
        return;
      }

      // Debounce
      if (livePeekTimer) {
        clearTimeout(livePeekTimer);
      }
      livePeekTimer = setTimeout(() => {
        refreshLivePeek(e.document);
      }, getLivePeekDebounceMs());
    });
  }

  /**
   * Re-execute the peeked statement and update the peek view.
   * Uses activePeekLine (the line where the peek is anchored) to find the
   * correct statement, so edits in other statements don't hijack the preview.
   */
  async function refreshLivePeek(document: vscode.TextDocument): Promise<void> {
    if (activePeekLine === undefined) {
      stopLivePeek();
      return;
    }

    const text = document.getText();
    const statements = parseSqlStatements(text);
    if (statements.length === 0) {
      return;
    }

    // Find the statement that contains or ends near the peek anchor line.
    // activePeekLine is the endLine of the peeked statement, so look for
    // the statement whose range includes that line.
    const peekOffset = document.offsetAt(
      new vscode.Position(activePeekLine, 0),
    );
    let target = statements[0];
    for (const stmt of statements) {
      if (peekOffset >= stmt.startOffset && peekOffset <= stmt.endOffset) {
        target = stmt;
        break;
      }
      // Also match if the peek line is just past the statement end (the
      // peek anchors at endLine which may be 1 past the last statement char)
      if (stmt.endOffset < peekOffset) {
        target = stmt;
      }
    }

    // Update activePeekLine in case the statement shifted due to edits above it
    const newEndLine = document.positionAt(target.endOffset).line;
    activePeekLine = newEndLine;

    const sql = text.slice(target.startOffset, target.endOffset).trim();
    if (!sql) {
      return;
    }

    // HTTP safety guard: skip live re-execution for remote sources without caching
    if (!httpBypassCheck && sqlContainsRemoteSource(sql)) {
      const hasCache = await isCacheHttpfsLoaded();
      if (!hasCache) {
        const shouldContinue = await showHttpCacheWarning();
        if (!shouldContinue) {
          return;
        } // Skip this refresh, keep last result
      }
    }

    const docUri = document.uri.toString();
    const pageSize = getPageSize();

    try {
      const result = await db.executeQuery(sql, pageSize);
      if (result.statements.length > 0) {
        const stmt = result.statements[0];
        cacheResult(docUri, target.startOffset, stmt.meta, stmt.page);
        const cached = getCachedResult(docUri, target.startOffset);
        if (cached) {
          resultDocProvider.setActivePeekResult(cached);
        }
      }
    } catch (error) {
      resultDocProvider.setActivePeekError(String(error));
    }

    codeLensProvider?.refresh();
  }

  function stopLivePeek(): void {
    if (livePeekTimer) {
      clearTimeout(livePeekTimer);
      livePeekTimer = undefined;
    }
    if (livePeekDisposable) {
      livePeekDisposable.dispose();
      livePeekDisposable = undefined;
    }
    livePeekDocUri = undefined;
    // Reset HTTP guard state for next session
    httpWarningShown = false;
    httpBypassCheck = false;
    cacheHttpfsLoaded = undefined;
  }

  // Stop live peek / clear peek state when user switches to a completely different file
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (!editor) {
        return;
      }
      const scheme = editor.document.uri.scheme;
      // Don't stop if focus moved to our peek result view
      if (scheme === RESULTS_SCHEME) {
        return;
      }
      // Don't stop if focus is still on the same SQL document
      const editorUri = editor.document.uri.toString();
      if (editorUri === livePeekDocUri || editorUri === activePeekDocUri) {
        return;
      }
      // Different document entirely — stop live peek and clear peek state
      stopLivePeek();
      activePeekDocUri = undefined;
      activePeekLine = undefined;
    }),
  );

  // Register Peek Results command (inline preview via Peek View)
  const peekResultsCmd = vscode.commands.registerCommand(
    "f4dataprqt.peekResults",
    async (
      uri: vscode.Uri,
      startOffset: number,
      endOffset: number,
      line: number,
    ) => {
      const docUri = uri.toString();

      // Check if a duckdb peek is already visible at the SAME statement.
      // If so, we can refresh content in-place without reopening.
      // If the peek is at a different line, we need to reopen at the new position.
      const peekEditorVisible = vscode.window.visibleTextEditors.some(
        (e) => e.document.uri.scheme === RESULTS_SCHEME,
      );
      const sameStatementPeek =
        peekEditorVisible &&
        activePeekDocUri === docUri &&
        activePeekLine === line;

      // Execute and get the virtual URI
      const virtualUri = await executeAndPeek(uri, startOffset, endOffset);
      if (!virtualUri) {
        vscode.window.showWarningMessage(vscode.l10n.t("No SQL to execute."));
        return;
      }

      codeLensProvider?.refresh();

      if (!sameStatementPeek) {
        // Open (or move) the peek widget at the end of the statement.
        // If a peek is open at a different line, VS Code will close the
        // old one and open at the new position.
        await vscode.commands.executeCommand(
          "editor.action.peekLocations",
          uri,
          new vscode.Position(line, 0),
          [new vscode.Location(virtualUri, new vscode.Position(0, 0))],
          "peek",
        );
      }
      // else: peek is at the same statement — the setActivePeekResult call
      // inside executeAndPeek already fired onDidChange, so the peek
      // view content refreshes automatically.

      // Track the active peek
      activePeekDocUri = docUri;
      activePeekLine = line;

      // Start live preview mode if the setting is enabled
      const livePreviewEnabled = vscode.workspace
        .getConfiguration("f4dataprqt")
        .get<boolean>("peekResults.livePreview", false);

      if (livePreviewEnabled && !livePeekDocUri) {
        startLivePeek(uri);

        // Warn about HTTP sources after the peek is open (non-blocking)
        const document = await vscode.workspace.openTextDocument(uri);
        const sql = document.getText().slice(startOffset, endOffset).trim();
        if (sql && sqlContainsRemoteSource(sql)) {
          const hasCache = await isCacheHttpfsLoaded();
          if (!hasCache) {
            showHttpCacheWarning();
          }
        }
      }
    },
  );

  // Register Select Database command (status bar click)
  const selectDbCmd = vscode.commands.registerCommand(
    "f4dataprqt.selectDatabase",
    async () => {
      // Get combined database state from DuckDB and settings
      const databases = await getCombinedDatabases(async (sql) => ({
        rows: await db.query(sql),
      }));

      const items: DatabasePickItem[] = [];

      // Add attached databases first
      const attachedDbs = databases.filter((d) => d.isAttached);
      for (const dbInfo of attachedDbs) {
        const isCurrent = dbInfo.alias === currentDatabase;
        // Show :memory: for the in-memory database
        const displayName =
          dbInfo.alias === "memory" ? ":memory:" : dbInfo.alias;
        let label = isCurrent ? `$(check) ${displayName}` : displayName;
        if (dbInfo.isReadOnly) {
          label += " 🔒";
        }

        items.push({
          label,
          description:
            dbInfo.alias === "memory" ? undefined : dbInfo.path || undefined,
          action: "switch",
          databaseName: dbInfo.alias,
        });
      }

      // Add detached databases (from settings but not attached)
      const detachedDbs = databases.filter(
        (d) => !d.isAttached && d.isConfigured,
      );
      if (detachedDbs.length > 0) {
        items.push({
          label: "",
          kind: vscode.QuickPickItemKind.Separator,
          action: "none",
        });
        items.push({
          label: vscode.l10n.t("Detached Databases"),
          kind: vscode.QuickPickItemKind.Separator,
          action: "none",
        });

        for (const dbInfo of detachedDbs) {
          // Show :memory: for memory-type databases
          const displayName =
            dbInfo.type === "memory" ? ":memory:" : dbInfo.alias;
          items.push({
            label: `$(debug-disconnect) ${displayName}`,
            description:
              dbInfo.type === "memory" ? undefined : dbInfo.path || undefined,
            detail: vscode.l10n.t("Click to attach"),
            action: "reattach",
            databaseName: dbInfo.alias,
          });
        }
      }

      // Add separator and actions
      items.push(
        { label: "", kind: vscode.QuickPickItemKind.Separator, action: "none" },
        {
          label: vscode.l10n.t("$(new-file) Create New Database..."),
          description: vscode.l10n.t("Create a new .duckdb file"),
          action: "create",
        },
        {
          label: vscode.l10n.t("$(folder-opened) Attach Existing..."),
          description: vscode.l10n.t("Attach an existing .duckdb file"),
          action: "attach",
        },
        {
          label: vscode.l10n.t("$(terminal) Attach with SQL..."),
          description: vscode.l10n.t("Run a custom ATTACH command (e.g. Postgres, SQLite)"),
          action: "manual",
        },
      );

      const selected = await vscode.window.showQuickPick(items, {
        placeHolder: vscode.l10n.t("🦆 Select Database"),
      });

      if (!selected || selected.action === "none") {
        return;
      }

      switch (selected.action) {
        case "create": {
          const fileUri = await vscode.window.showSaveDialog({
            filters: { "DuckDB Database": ["duckdb"] },
            title: vscode.l10n.t("Create New DuckDB Database"),
            defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
          });

          if (fileUri) {
            const filePath = fileUri.fsPath;
            const alias = path.basename(filePath, path.extname(filePath));

            try {
              await attachDatabaseAndUse((sql) => db.run(sql), filePath, alias);
              currentDatabase = alias;
              updateStatusBar();
              databaseExplorer.refresh();

              // Save to workspace settings
              await addDatabaseToSettings({
                alias,
                type: "file",
                path: filePath,
                attached: true,
              });
              await setDefaultDatabase(alias);

              vscode.window.showInformationMessage(
                vscode.l10n.t("🦆 Created database: {0}", alias),
              );
            } catch (error) {
              vscode.window.showErrorMessage(
                vscode.l10n.t("Failed to create database: {0}", String(error)),
              );
            }
          }
          break;
        }

        case "attach": {
          const fileUri = await vscode.window.showOpenDialog({
            canSelectFiles: true,
            canSelectFolders: false,
            canSelectMany: false,
            filters: { "DuckDB Database": ["duckdb", "db"] },
            title: vscode.l10n.t("Attach DuckDB Database File"),
          });

          if (fileUri && fileUri[0]) {
            const filePath = fileUri[0].fsPath;
            const alias = path.basename(filePath, path.extname(filePath));

            // Ask if read-only
            const readOnlyChoice = await vscode.window.showQuickPick(
              [
                {
                  label: vscode.l10n.t("Read & Write"),
                  description: vscode.l10n.t("Full access to database"),
                  readOnly: false,
                },
                {
                  label: vscode.l10n.t("Read Only"),
                  description: vscode.l10n.t("No modifications allowed"),
                  readOnly: true,
                },
              ],
              { placeHolder: vscode.l10n.t("Select access mode") },
            );

            if (!readOnlyChoice) {
              break;
            }

            try {
              await attachDatabaseAndUse(
                (sql) => db.run(sql),
                filePath,
                alias,
                readOnlyChoice.readOnly,
              );
              currentDatabase = alias;
              updateStatusBar();
              databaseExplorer.refresh();

              // Save to workspace settings
              await addDatabaseToSettings({
                alias,
                type: "file",
                path: filePath,
                readOnly: readOnlyChoice.readOnly || undefined,
                attached: true,
              });
              await setDefaultDatabase(alias);

              const modeLabel = readOnlyChoice.readOnly ? vscode.l10n.t(" (read-only)") : "";
              vscode.window.showInformationMessage(
                vscode.l10n.t("🦆 Attached database: {0}{1}", alias, String(modeLabel)),
              );
            } catch (error) {
              vscode.window.showErrorMessage(
                vscode.l10n.t("Failed to attach database: {0}", String(error)),
              );
            }
          }
          break;
        }

        case "reattach": {
          if (selected.databaseName) {
            // Re-attach a detached database from settings
            const configs = getConfiguredDatabases();
            const config = configs.find(
              (c) => c.alias === selected.databaseName,
            );

            if (!config) {
              vscode.window.showErrorMessage(
                vscode.l10n.t("No configuration found for database: {0}", selected.databaseName),
              );
              break;
            }

            // For file databases, ask about read-only mode
            let readOnly = config.readOnly ?? false;
            if (config.type === "file") {
              const readOnlyChoice = await vscode.window.showQuickPick(
                [
                  {
                    label: vscode.l10n.t("Read & Write"),
                    description: vscode.l10n.t("Full access to database"),
                    readOnly: false,
                  },
                  {
                    label: vscode.l10n.t("Read Only"),
                    description: vscode.l10n.t("No modifications allowed"),
                    readOnly: true,
                  },
                ],
                {
                  placeHolder: vscode.l10n.t("Select access mode"),
                  // Pre-select the current mode
                },
              );

              if (!readOnlyChoice) {
                break;
              } // User cancelled
              readOnly = readOnlyChoice.readOnly;
            }

            try {
              const workspaceRoot =
                vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
              const runFn = (sql: string) => db.run(sql);

              switch (config.type) {
                case "memory":
                  await attachMemoryDatabase(runFn, config.alias);
                  break;
                case "file":
                  if (config.path) {
                    const filePath = config.path.startsWith("/")
                      ? config.path
                      : path.join(workspaceRoot, config.path);
                    await attachDatabase(
                      runFn,
                      filePath,
                      config.alias,
                      readOnly,
                    );
                  }
                  break;
                case "manual":
                  if (config.sql) {
                    await runManualSql(runFn, config.sql);
                  }
                  break;
              }

              // Update settings to mark as attached and save readOnly state
              await updateDatabaseAttachedState(selected.databaseName, true);
              if (config.type === "file" && readOnly !== config.readOnly) {
                await updateDatabaseReadOnlyState(
                  selected.databaseName,
                  readOnly,
                );
              }
              databaseExplorer.refresh();
              const modeLabel = readOnly ? vscode.l10n.t(" (read-only)") : "";
              vscode.window.showInformationMessage(
                vscode.l10n.t("🦆 Attached database: {0}{1}", selected.databaseName, String(modeLabel)),
              );
            } catch (error) {
              vscode.window.showErrorMessage(
                vscode.l10n.t("Failed to attach database: {0}", String(error)),
              );
            }
          }
          break;
        }

        case "manual": {
          // Let user enter a custom ATTACH SQL command
          const sql = await vscode.window.showInputBox({
            prompt: vscode.l10n.t("Enter the ATTACH SQL command"),
            placeHolder:
              "ATTACH 'postgres://user:pass@host:5432/db' AS mydb (TYPE postgres)",
            ignoreFocusOut: true,
            validateInput: (value) => {
              if (!value.trim()) {
                return vscode.l10n.t("SQL command is required");
              }
              return undefined;
            },
          });

          if (!sql) {
            break;
          }

          // Extract alias from SQL: ... AS "alias" or AS alias
          let alias = "";
          const aliasMatch = sql.match(/\bAS\s+(?:"([^"]+)"|(\w+))/i);
          if (aliasMatch) {
            alias = aliasMatch[1] || aliasMatch[2];
          }

          // Only prompt for alias if we couldn't parse one from the SQL
          if (!alias) {
            const enteredAlias = await vscode.window.showInputBox({
              prompt: vscode.l10n.t("Could not detect alias — enter a name for this database"),
              ignoreFocusOut: true,
              validateInput: (value) => {
                if (!value.trim()) {
                  return vscode.l10n.t("Alias is required");
                }
                return undefined;
              },
            });

            if (!enteredAlias) {
              break;
            }
            alias = enteredAlias;
          }

          try {
            await runManualSql((s) => db.run(s), sql);
            currentDatabase = alias;
            updateStatusBar();
            databaseExplorer.refresh();

            // Save to workspace settings as manual type
            await addDatabaseToSettings({
              alias,
              type: "manual",
              sql,
              attached: true,
            });
            await setDefaultDatabase(alias);

            vscode.window.showInformationMessage(
              vscode.l10n.t("🦆 Attached database: {0}", alias),
            );
          } catch (error) {
            vscode.window.showErrorMessage(
              vscode.l10n.t("Failed to execute ATTACH command: {0}", String(error)),
            );
          }
          break;
        }

        case "switch": {
          if (selected.databaseName) {
            try {
              await switchDatabase((sql) => db.run(sql), selected.databaseName);
              currentDatabase = selected.databaseName;
              updateStatusBar();
              databaseExplorer.refresh();

              // Update default database in settings
              await setDefaultDatabase(selected.databaseName);
            } catch (error) {
              vscode.window.showErrorMessage(
                vscode.l10n.t("Failed to switch database: {0}", String(error)),
              );
            }
          }
          break;
        }
      }
    },
  );

  // Register Manage Extensions command
  const manageExtCmd = vscode.commands.registerCommand(
    "f4dataprqt.manageExtensions",
    async () => {
      await showExtensionsQuickPick(db);
      extensionsExplorer.refresh();
    },
  );

  // Register Query File command (right-click on data files)
  // Helper to get display path (relative if within workspace)
  function getDisplayPath(uri: vscode.Uri): string {
    const filePath = uri.fsPath;
    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (workspaceRoot && filePath.startsWith(workspaceRoot)) {
      return "./" + path.relative(workspaceRoot, filePath);
    }
    return filePath;
  }

  function getQueryForFile(uri: vscode.Uri): string {
    return buildQueryFileSql(getDisplayPath(uri));
  }

  const queryFileCmd = vscode.commands.registerCommand(
    "f4dataprqt.queryFile",
    async (uri: vscode.Uri) => {
      if (!uri) {
        vscode.window.showWarningMessage(vscode.l10n.t("No file selected"));
        return;
      }

      const sql = getQueryForFile(uri);

      // Open new SQL file with the query
      const doc = await vscode.workspace.openTextDocument({
        content: sql,
        language: "sql",
      });
      await vscode.window.showTextDocument(doc);

      // Execute the query
      try {
        const pageSize = getPageSize();
        const result = await db.executeQuery(sql, pageSize);
        showResultsPanel(
          result,
          context,
          doc.uri.toString(),
          pageSize,
          getMaxCopyRows(),
        );
      } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t("Query failed: {0}", String(error)));
      }
    },
  );

  const copyQueryCmd = vscode.commands.registerCommand(
    "f4dataprqt.copyQuery",
    async (uri: vscode.Uri) => {
      if (!uri) {
        vscode.window.showWarningMessage(vscode.l10n.t("No file selected"));
        return;
      }

      const sql = getQueryForFile(uri);
      await vscode.env.clipboard.writeText(sql);
      vscode.window.showInformationMessage(vscode.l10n.t("Query copied to clipboard"));
    },
  );

  const summarizeFileCmd = vscode.commands.registerCommand(
    "f4dataprqt.summarizeFile",
    async (uri: vscode.Uri) => {
      if (!uri) {
        vscode.window.showWarningMessage(vscode.l10n.t("No file selected"));
        return;
      }

      const displayPath = getDisplayPath(uri);
      const sql = buildSummarizeFileSql(displayPath);

      // Open new SQL file with the query
      const doc = await vscode.workspace.openTextDocument({
        content: sql,
        language: "sql",
      });
      await vscode.window.showTextDocument(doc);

      // Execute the query
      await vscode.commands.executeCommand("f4dataprqt.executeQuery");
    },
  );

  // File listing function for autocomplete
  async function listFilesForAutocomplete(
    dirPath: string,
  ): Promise<{ name: string; isDirectory: boolean }[]> {
    try {
      // Get workspace folder or document folder
      const workspaceFolders = vscode.workspace.workspaceFolders;
      let baseUri: vscode.Uri;

      if (workspaceFolders && workspaceFolders.length > 0) {
        baseUri = workspaceFolders[0].uri;
      } else {
        // No workspace, return empty
        return [];
      }

      // Resolve the directory path
      let targetUri: vscode.Uri;
      if (dirPath === "." || dirPath === "") {
        targetUri = baseUri;
      } else if (dirPath.startsWith("/")) {
        // Absolute path
        targetUri = vscode.Uri.file(dirPath);
      } else {
        // Relative path
        targetUri = vscode.Uri.joinPath(baseUri, dirPath);
      }

      const entries = await vscode.workspace.fs.readDirectory(targetUri);

      return entries
        .filter(([name]) => !name.startsWith(".")) // Hide dotfiles
        .map(([name, type]) => ({
          name,
          isDirectory: type === vscode.FileType.Directory,
        }))
        .sort((a, b) => {
          // Directories first, then alphabetical
          if (a.isDirectory && !b.isDirectory) {
            return -1;
          }
          if (!a.isDirectory && b.isDirectory) {
            return 1;
          }
          return a.name.localeCompare(b.name);
        });
    } catch (error) {
      console.error("🦆 Failed to list files:", error);
      return [];
    }
  }

  // Register SQL autocomplete provider (behind experimental setting)
  const completionProvider = vscode.languages.registerCompletionItemProvider(
    "sql",
    {
      async provideCompletionItems(document, position) {
        // Check if autocomplete is enabled
        const config = vscode.workspace.getConfiguration("f4dataprqt");
        if (!config.get<boolean>("autocomplete.enabled", false)) {
          return [];
        }

        try {
          // Get full document text and cursor position
          const fullText = document.getText();
          const cursorPosition = document.offsetAt(position);

          // Skip DESCRIBE for remote sources if cache_httpfs is not loaded
          const skipRemote = !(await isCacheHttpfsLoaded());

          const suggestions = await getAutocompleteSuggestions(
            (sql) => db.query(sql),
            fullText,
            cursorPosition,
            listFilesForAutocomplete,
            skipRemote,
          );

          return suggestions.map(
            ({ suggestion, suggestionStart, kind, detail }) => {
              const item = new vscode.CompletionItem(suggestion);

              // Map our kind to VS Code's CompletionItemKind
              // See: https://code.visualstudio.com/docs/editing/intellisense#_types-of-completions
              switch (kind) {
                case "keyword":
                  item.kind = vscode.CompletionItemKind.Keyword;
                  break;
                case "function":
                  item.kind = vscode.CompletionItemKind.Function;
                  break;
                case "database":
                  item.kind = vscode.CompletionItemKind.Event; // Stands out visually
                  break;
                case "schema":
                  item.kind = vscode.CompletionItemKind.Module; // Namespace/container concept
                  break;
                case "table":
                  item.kind = vscode.CompletionItemKind.Class; // Structured data type
                  break;
                case "view":
                  item.kind = vscode.CompletionItemKind.Interface; // Similar to table but virtual
                  break;
                case "column":
                  item.kind = vscode.CompletionItemKind.Field;
                  break;
                case "file":
                  item.kind = vscode.CompletionItemKind.File;
                  break;
                default:
                  item.kind = vscode.CompletionItemKind.Text;
              }

              // Add detail (e.g., data type for columns)
              if (detail) {
                item.detail = detail;
              }

              const startPos = document.positionAt(suggestionStart);
              item.range = new vscode.Range(startPos, position);

              // Re-trigger suggestions after inserting database/schema (they end with .)
              if (kind === "database" || kind === "schema") {
                item.command = {
                  command: "editor.action.triggerSuggest",
                  title: vscode.l10n.t("Re-trigger completions"),
                };
              }

              return item;
            },
          );
        } catch (error) {
          console.error("🦆 Autocomplete error:", error);
          return [];
        }
      },
    },
    " ",
    ".",
    "(",
    ",",
    "'", // Trigger on opening quote for file paths
    '"', // Trigger on opening quote for file paths
    "/", // Trigger on slash for path navigation
  );

  // ============================================
  // Database Explorer
  // ============================================

  const databaseExplorer = new DatabaseExplorer(async (sql: string) => {
    const rows = await db.query(sql);
    return { rows };
  });

  const treeView = vscode.window.createTreeView("f4dataprqt.databaseExplorer", {
    treeDataProvider: databaseExplorer,
    showCollapseAll: true,
  });

  // Kick off auto-attach in the background. Each attach runs on its own
  // connection with a timeout, so a stuck remote ATTACH (e.g. Postgres
  // while off VPN) never blocks activation, the main connection, or the
  // custom editor that might have triggered activation in the first place.
  autoAttachDatabases(db, () => {
    databaseExplorer.refresh();
    updateStatusBar();
  }).catch((error) => {
    console.error("🦆 autoAttachDatabases failed:", error);
  });

  // Results grid context menu: VS Code's default Cut/Copy/Paste are hidden
  // there (cells are read-only), so Copy is routed to the focused panel.
  const resultsCopySelectionCmd = vscode.commands.registerCommand(
    "f4dataprqt.results.copySelection",
    () => {
      postToActiveResultsPanel({ type: "copySelection" });
    },
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("f4dataprqt.openSettings", () =>
      vscode.commands.executeCommand(
        "workbench.action.openSettings",
        `@ext:${context.extension.id}`,
      ),
    ),
  );

  const explorerRefreshCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.refresh",
    () => {
      databaseExplorer.refresh();
    },
  );

  const explorerSelectTop100Cmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.selectTop100",
    async (node: ExplorerNode) => {
      if (node.type !== "table" && node.type !== "view") {
        return;
      }

      const schema = node.schema || "main";
      const sql = buildSelectTopSql(
        node.database!,
        schema,
        node.name,
        getDefaultRowLimit(),
      );

      try {
        const pageSize = getPageSize();
        const result = await db.executeQuery(sql, pageSize);
        showResultsPanel(
          result,
          context,
          `explorer-${node.name}`,
          pageSize,
          getMaxCopyRows(),
        );
      } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t("Query failed: {0}", String(error)));
      }
    },
  );

  const explorerDescribeCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.describe",
    async (node: ExplorerNode) => {
      if (node.type !== "table" && node.type !== "view") {
        return;
      }

      const schema = node.schema || "main";
      const sql = buildDescribeSql(node.database!, schema, node.name);

      try {
        const pageSize = getPageSize();
        const result = await db.executeQuery(sql, pageSize);
        showResultsPanel(
          result,
          context,
          `describe-${node.name}`,
          pageSize,
          getMaxCopyRows(),
        );
      } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t("Describe failed: {0}", String(error)));
      }
    },
  );

  const explorerSummarizeCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.summarize",
    async (node: ExplorerNode) => {
      if (node.type !== "table" && node.type !== "view") {
        return;
      }

      const schema = node.schema || "main";
      const sql = buildSummarizeSql(node.database!, schema, node.name);

      try {
        const pageSize = getPageSize();
        const result = await db.executeQuery(sql, pageSize);
        showResultsPanel(
          result,
          context,
          `summarize-${node.name}`,
          pageSize,
          getMaxCopyRows(),
        );
      } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t("Summarize failed: {0}", String(error)));
      }
    },
  );

  const explorerViewDefinitionCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.viewDefinition",
    async (node: ExplorerNode) => {
      if (node.type !== "table" && node.type !== "view") {
        return;
      }

      const schema = node.schema || "main";
      try {
        let definition: string;
        if (node.type === "view") {
          definition = await getViewDefinition(
            async (sql) => {
              const rows = await db.query(sql);
              return { rows };
            },
            node.database!,
            schema,
            node.name,
          );
        } else {
          definition = await getTableDefinition(
            async (sql) => {
              const rows = await db.query(sql);
              return { rows };
            },
            node.database!,
            schema,
            node.name,
          );
        }

        // Open in new SQL tab
        const doc = await vscode.workspace.openTextDocument({
          content: definition,
          language: "sql",
        });
        await vscode.window.showTextDocument(doc);
      } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t("Failed to get definition: {0}", String(error)));
      }
    },
  );

  const explorerOpenOverviewCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.openOverview",
    async (node: ExplorerNode) => {
      if (node.type !== "table" && node.type !== "view") {
        return;
      }
      const schema = node.schema || "main";
      const uri = buildTableUri(
        node.database!,
        schema,
        node.name,
        node.type === "view",
      );
      await vscode.commands.executeCommand(
        "vscode.openWith",
        uri,
        TableEditorProvider.viewType,
        { preview: true },
      );
    },
  );

  const explorerCopyNameCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.copyName",
    async (node: ExplorerNode) => {
      let name = node.name;
      if (node.type === "column") {
        const schema = node.schema || "main";
        name = `"${node.database}"."${schema}"."${node.tableName}"."${node.name}"`;
      } else if (node.type === "table" || node.type === "view") {
        const schema = node.schema || "main";
        name = `"${node.database}"."${schema}"."${node.name}"`;
      } else if (node.type === "schema") {
        name = `"${node.database}"."${node.name}"`;
      } else if (node.type === "database") {
        name = `"${node.name}"`;
      }
      await vscode.env.clipboard.writeText(name);
      vscode.window.showInformationMessage(vscode.l10n.t("Copied: {0}", name));
    },
  );

  const explorerSelectColumnCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.selectColumn",
    async (node: ExplorerNode) => {
      if (node.type !== "column") {
        return;
      }

      const schema = node.schema || "main";
      const qualifiedTable = `"${node.database}"."${schema}"."${node.tableName}"`;
      const limit = getDefaultRowLimit();
      const sql = `SELECT "${node.name}", COUNT(*) AS count FROM ${qualifiedTable} GROUP BY "${node.name}" ORDER BY count DESC LIMIT ${limit}`;

      try {
        const pageSize = getPageSize();
        const result = await db.executeQuery(sql, pageSize);
        showResultsPanel(
          result,
          context,
          `explorer-col-${node.tableName}-${node.name}`,
          pageSize,
          getMaxCopyRows(),
        );
      } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t("Query failed: {0}", String(error)));
      }
    },
  );

  const explorerDropCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.drop",
    async (node: ExplorerNode) => {
      if (node.type !== "table" && node.type !== "view") {
        return;
      }

      const objectType = node.type === "table" ? "TABLE" : "VIEW";
      const schema = node.schema || "main";

      const drop = vscode.l10n.t("Drop");
      const confirm = await vscode.window.showWarningMessage(
        vscode.l10n.t("Are you sure you want to drop {0} {1}?", objectType, node.name),
        { modal: true },
        drop,
      );

      if (confirm === drop) {
        try {
          await dropObject(
            (sql) => db.run(sql),
            objectType,
            node.database!,
            schema,
            node.name,
          );
          databaseExplorer.refresh();
          vscode.window.showInformationMessage(
            vscode.l10n.t("Dropped {0} {1}", String(objectType), node.name),
          );
        } catch (error) {
          vscode.window.showErrorMessage(vscode.l10n.t("Failed to drop: {0}", String(error)));
        }
      }
    },
  );

  const explorerHideSchemaCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.hideSchema",
    async (node: ExplorerNode) => {
      if (node.type !== "schema") {
        return;
      }

      const hide = vscode.l10n.t("Hide");
      const confirm = await vscode.window.showWarningMessage(
        vscode.l10n.t("Hide schema \"{0}\" from the explorer? You can restore it in Settings > DuckDB > Explorer: Ignored Schemas.", node.name),
        hide,
      );
      if (confirm !== hide) {
        return;
      }

      await addIgnoredSchema(node.name);
      databaseExplorer.refresh();
      vscode.window.showInformationMessage(
        vscode.l10n.t("Schema \"{0}\" is now hidden from the explorer.", node.name),
      );
    },
  );

  const explorerShowHiddenSchemasCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.showHiddenSchemas",
    async () => {
      const ignored = getIgnoredSchemas();
      if (ignored.length === 0) {
        vscode.window.showInformationMessage(
          vscode.l10n.t("No schemas are currently hidden."),
        );
        return;
      }

      const selected = await vscode.window.showQuickPick(ignored, {
        placeHolder: vscode.l10n.t("Select a schema to show again"),
        canPickMany: true,
        title: vscode.l10n.t("Hidden Schemas"),
      });

      if (selected && selected.length > 0) {
        const config = getWorkspaceConfig();
        const current = config.get<string[]>("explorer.ignoredSchemas", []);
        const updated = current.filter((s) => !selected.includes(s));
        await config.update(
          "explorer.ignoredSchemas",
          updated,
          vscode.ConfigurationTarget.Workspace,
        );
        databaseExplorer.refresh();
        vscode.window.showInformationMessage(
          vscode.l10n.t("Restored {0} schema(s) to the explorer.", selected.length),
        );
      }
    },
  );

  const explorerFindTableCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.findTable",
    async () => {
      const queryFn = async (sql: string) => ({
        rows: await db.query(sql),
      });

      // Gather all tables/views from all attached databases and schemas
      const items: Array<{
        label: string;
        description: string;
        detail: string;
        database: string;
        schema: string;
        name: string;
        objectType: "table" | "view";
      }> = [];

      try {
        const databases = await getAttachedDatabases(queryFn);
        for (const database of databases) {
          if (database.isInternal) {
            continue;
          }
          const schemas = await getSchemas(queryFn, database.name);
          for (const schema of schemas) {
            const tables = await getTables(queryFn, database.name, schema.name);
            for (const table of tables) {
              const icon = table.type === "view" ? "$(eye)" : "$(table)";
              items.push({
                label: `${icon} ${table.name}`,
                description: `${database.name}.${schema.name}`,
                detail:
                  table.rowCount !== undefined
                    ? `${table.type} — ${table.rowCount.toLocaleString()} rows`
                    : table.type,
                database: database.name,
                schema: schema.name,
                name: table.name,
                objectType: table.type,
              });
            }
          }
        }
      } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t("Failed to search tables: {0}", String(error)));
        return;
      }

      if (items.length === 0) {
        vscode.window.showInformationMessage(vscode.l10n.t("No tables or views found."));
        return;
      }

      const selected = await vscode.window.showQuickPick(items, {
        placeHolder: vscode.l10n.t("Type to search for a table or view..."),
        matchOnDescription: true,
        matchOnDetail: true,
        title: vscode.l10n.t("Find Table or View"),
      });

      if (selected) {
        // Run Select Top Rows on the selected table
        const limit = getDefaultRowLimit();
        const sql = buildSelectTopSql(
          selected.database,
          selected.schema,
          selected.name,
          limit,
        );
        try {
          const pageSize = getPageSize();
          const result = await db.executeQuery(sql, pageSize);
          showResultsPanel(
            result,
            context,
            `explorer-${selected.name}`,
            pageSize,
            getMaxCopyRows(),
          );
        } catch (error) {
          vscode.window.showErrorMessage(vscode.l10n.t("Query failed: {0}", String(error)));
        }
      }
    },
  );

  const explorerCopyAsInsertCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.copyAsInsert",
    async (node: ExplorerNode) => {
      if (node.type !== "table" && node.type !== "view") {
        return;
      }

      const schema = node.schema || "main";
      const queryFn = async (sql: string) => ({
        rows: await db.query(sql),
      });

      try {
        // Get column info for the INSERT template
        const result = await queryFn(`
          SELECT column_name, data_type
          FROM information_schema.columns
          WHERE table_catalog = '${node.database}'
            AND table_schema = '${schema}'
            AND table_name = '${node.name}'
          ORDER BY ordinal_position
        `);

        const columns = result.rows.map((r) => r.column_name as string);
        const placeholders = result.rows.map((r) => {
          const dt = (r.data_type as string).toUpperCase();
          if (
            dt.includes("INT") ||
            dt.includes("FLOAT") ||
            dt.includes("DOUBLE") ||
            dt.includes("DECIMAL") ||
            dt.includes("NUMERIC")
          ) {
            return "0";
          }
          if (dt.includes("BOOL")) {
            return "false";
          }
          if (
            dt.includes("DATE") ||
            dt.includes("TIME") ||
            dt.includes("TIMESTAMP")
          ) {
            return `'${new Date().toISOString().slice(0, 10)}'`;
          }
          return "''";
        });

        const qualifiedName = `"${node.database}"."${schema}"."${node.name}"`;
        const sql = `INSERT INTO ${qualifiedName} (\n    ${columns
          .map((c) => `"${c}"`)
          .join(",\n    ")}\n) VALUES (\n    ${placeholders.join(
          ",\n    ",
        )}\n);`;

        await vscode.env.clipboard.writeText(sql);
        vscode.window.showInformationMessage(
          vscode.l10n.t("Copied INSERT template to clipboard"),
        );
      } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t("Failed to generate INSERT: {0}", String(error)));
      }
    },
  );

  const explorerCopyAsCreateCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.copyAsCreate",
    async (node: ExplorerNode) => {
      if (node.type !== "table" && node.type !== "view") {
        return;
      }

      const schema = node.schema || "main";
      const queryFn = async (sql: string) => ({
        rows: await db.query(sql),
      });

      try {
        let ddl: string;
        if (node.type === "view") {
          ddl = await getViewDefinition(
            queryFn,
            node.database!,
            schema,
            node.name,
          );
        } else {
          ddl = await getTableDefinition(
            queryFn,
            node.database!,
            schema,
            node.name,
          );
        }
        await vscode.env.clipboard.writeText(ddl);
        vscode.window.showInformationMessage(
          vscode.l10n.t("Copied CREATE {0} to clipboard", String(node.type === "view" ? "VIEW" : "TABLE")),
        );
      } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t("Failed to generate DDL: {0}", String(error)));
      }
    },
  );

  // Database management commands
  const explorerUseDatabaseCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.useDatabase",
    async (node: ExplorerNode) => {
      if (node.type !== "database") {
        return;
      }

      try {
        await switchDatabase(async (sql) => db.run(sql), node.name);
        await setDefaultDatabase(node.name);
        currentDatabase = node.name;
        updateStatusBar();
        databaseExplorer.refresh();
        vscode.window.showInformationMessage(
          vscode.l10n.t("Now using database: {0}", node.name),
        );
      } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t("Failed to switch database: {0}", String(error)));
      }
    },
  );

  const explorerAttachDatabaseCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.attachDatabase",
    async () => {
      // Reuse the existing selectDatabase command which has attach functionality
      await vscode.commands.executeCommand("f4dataprqt.selectDatabase");
      databaseExplorer.refresh();
    },
  );

  const explorerDetachDatabaseCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.detachDatabase",
    async (node: ExplorerNode) => {
      if (node.type !== "database") {
        return;
      }
      if (node.name === "memory") {
        vscode.window.showWarningMessage(
          vscode.l10n.t("Cannot detach the default memory database"),
        );
        return;
      }

      try {
        // Query DuckDB for the actual current database
        // (the local variable can be out of sync if the user ran USE manually)
        const actualCurrentDb = await getCurrentDatabase(async (s) => ({
          rows: await db.query(s),
        }));

        // If this is the current database, switch to memory first
        // (DuckDB won't allow detaching the default database)
        if (node.name === actualCurrentDb) {
          await switchDatabase(async (sql) => db.run(sql), "memory");
          currentDatabase = "memory";
        }

        // Detach from DuckDB
        await detachDatabase(async (sql) => db.run(sql), node.name);

        // Update settings to mark as detached (don't remove)
        await updateDatabaseAttachedState(node.name, false);

        databaseExplorer.refresh();
        updateStatusBar();
        vscode.window.showInformationMessage(vscode.l10n.t("Detached database: {0}", node.name));
      } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t("Failed to detach database: {0}", String(error)));
      }
    },
  );

  // Reload a file database: DETACH + ATTACH with the same alias and mode, so
  // changes written to the file by another process show up in the explorer.
  const explorerReloadDatabaseCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.reloadDatabase",
    async (node: ExplorerNode) => {
      if (node.type !== "database") {
        return;
      }

      const config = getConfiguredDatabases().find(
        (c) => c.alias === node.name,
      );
      if (!config || config.type !== "file" || !config.path) {
        vscode.window.showWarningMessage(
          vscode.l10n.t("Reload is only available for file databases: {0}", node.name),
        );
        return;
      }

      const workspaceRoot =
        vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
      const filePath = path.isAbsolute(config.path)
        ? config.path
        : path.resolve(workspaceRoot, config.path);
      const readOnly = config.readOnly ?? false;
      const runFn = (sql: string) => db.run(sql);

      let wasCurrent = false;
      let detached = false;
      try {
        const actualCurrentDb = await getCurrentDatabase(async (s) => ({
          rows: await db.query(s),
        }));
        wasCurrent = node.name === actualCurrentDb;

        // DuckDB won't allow detaching the default database
        if (wasCurrent) {
          await switchDatabase(runFn, "memory");
          currentDatabase = "memory";
        }

        await detachDatabase(runFn, node.name);
        detached = true;
        await attachDatabase(runFn, filePath, config.alias, readOnly);

        if (wasCurrent) {
          await switchDatabase(runFn, node.name);
          currentDatabase = node.name;
        }

        vscode.window.showInformationMessage(vscode.l10n.t("Reloaded database: {0}", node.name));
      } catch (error) {
        // Re-attach failed (file missing, locked by another process, …):
        // keep the database listed as detached so it can be retried.
        if (detached) {
          await updateDatabaseAttachedState(node.name, false);
        }
        vscode.window.showErrorMessage(vscode.l10n.t("Failed to reload database: {0}", String(error)));
      } finally {
        databaseExplorer.refresh();
        updateStatusBar();
      }
    },
  );

  // Reattach a detached database (prompts for read-only mode for file databases)
  const explorerReattachDatabaseCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.reattachDatabase",
    async (node: ExplorerNode, forceReadOnly?: boolean) => {
      if (node.type !== "database-detached") {
        return;
      }

      // Find the config for this database
      const configs = getConfiguredDatabases();
      const config = configs.find((c) => c.alias === node.name);

      if (!config) {
        vscode.window.showErrorMessage(
          vscode.l10n.t("No configuration found for database: {0}", node.name),
        );
        return;
      }

      // For file databases, ask about read-only mode (unless forced)
      let readOnly = config.readOnly ?? false;
      if (config.type === "file" && forceReadOnly === undefined) {
        const readOnlyChoice = await vscode.window.showQuickPick(
          [
            {
              label: vscode.l10n.t("Read & Write"),
              description: vscode.l10n.t("Full access to database"),
              readOnly: false,
            },
            {
              label: vscode.l10n.t("Read Only"),
              description: vscode.l10n.t("No modifications allowed"),
              readOnly: true,
            },
          ],
          { placeHolder: vscode.l10n.t("Select access mode") },
        );

        if (!readOnlyChoice) {
          return;
        } // User cancelled
        readOnly = readOnlyChoice.readOnly;
      } else if (forceReadOnly !== undefined) {
        readOnly = forceReadOnly;
      }

      try {
        const workspaceRoot =
          vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
        const runFn = (sql: string) => db.run(sql);

        // Attach based on type
        switch (config.type) {
          case "memory":
            await attachMemoryDatabase(runFn, config.alias);
            break;
          case "file":
            if (config.path) {
              const filePath = config.path.startsWith("/")
                ? config.path
                : path.join(workspaceRoot, config.path);
              await attachDatabase(runFn, filePath, config.alias, readOnly);
            }
            break;
          case "manual":
            if (config.sql) {
              await runManualSql(runFn, config.sql);
            }
            break;
        }

        // Update settings to mark as attached and save readOnly state
        await updateDatabaseAttachedState(node.name, true);
        if (config.type === "file" && readOnly !== config.readOnly) {
          await updateDatabaseReadOnlyState(node.name, readOnly);
        }

        databaseExplorer.refresh();
        const modeLabel = readOnly ? vscode.l10n.t(" (read-only)") : "";
        vscode.window.showInformationMessage(
          vscode.l10n.t("Attached database: {0}{1}", node.name, String(modeLabel)),
        );
      } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t("Failed to attach database: {0}", String(error)));
      }
    },
  );

  // Forget a database (remove from settings completely)
  const explorerForgetDatabaseCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.forgetDatabase",
    async (node: ExplorerNode) => {
      if (node.type !== "database-detached") {
        return;
      }

      const remove = vscode.l10n.t("Remove");
      const confirm = await vscode.window.showWarningMessage(
        vscode.l10n.t("Remove \"{0}\" from workspace settings?", node.name),
        { modal: true },
        remove,
      );

      if (confirm === remove) {
        try {
          await removeDatabaseFromSettings(node.name);
          databaseExplorer.refresh();
          vscode.window.showInformationMessage(
            vscode.l10n.t("Removed database configuration: {0}", node.name),
          );
        } catch (error) {
          vscode.window.showErrorMessage(vscode.l10n.t("Failed to remove database: {0}", String(error)));
        }
      }
    },
  );

  // New Schema command - creates directly
  const explorerNewSchemaCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.newSchema",
    async (node: ExplorerNode) => {
      if (node.type !== "database") {
        return;
      }

      const schemaName = await vscode.window.showInputBox({
        prompt: vscode.l10n.t("Enter schema name"),
        placeHolder: "my_schema",
        validateInput: (value) => {
          if (!value || !value.trim()) {
            return vscode.l10n.t("Schema name is required");
          }
          if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) {
            return vscode.l10n.t("Invalid schema name");
          }
          return null;
        },
      });

      if (!schemaName) {
        return;
      }

      try {
        await createSchema((sql) => db.run(sql), node.name, schemaName);
        databaseExplorer.refresh();
        vscode.window.showInformationMessage(
          vscode.l10n.t("Created schema: {0}.{1}", node.name, schemaName),
        );
      } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t("Failed to create schema: {0}", String(error)));
      }
    },
  );

  // New Table command - opens boilerplate
  const explorerNewTableCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.newTable",
    async (node: ExplorerNode) => {
      const database = node.database || node.name;
      const schema = node.type === "schema" ? node.name : node.schema || "main";

      const sql = buildNewTableBoilerplate(database, schema);

      const doc = await vscode.workspace.openTextDocument({
        content: sql,
        language: "sql",
      });
      await vscode.window.showTextDocument(doc);
    },
  );

  // New View command - opens boilerplate
  const explorerNewViewCmd = vscode.commands.registerCommand(
    "f4dataprqt.explorer.newView",
    async (node: ExplorerNode) => {
      const database = node.database || node.name;
      const schema = node.type === "schema" ? node.name : node.schema || "main";

      const sql = buildNewViewBoilerplate(database, schema);

      const doc = await vscode.workspace.openTextDocument({
        content: sql,
        language: "sql",
      });
      await vscode.window.showTextDocument(doc);
    },
  );

  // ============================================
  // Query History Explorer
  // ============================================

  const historyExplorer = new HistoryExplorer();

  const historyTreeView = vscode.window.createTreeView("f4dataprqt.queryHistory", {
    treeDataProvider: historyExplorer,
    showCollapseAll: true,
  });

  const historyRefreshCmd = vscode.commands.registerCommand(
    "f4dataprqt.history.refresh",
    () => {
      historyExplorer.refresh();
    },
  );

  const historySearchCmd = vscode.commands.registerCommand(
    "f4dataprqt.history.search",
    async () => {
      const entries = getHistoryService().getEntries();

      if (entries.length === 0) {
        vscode.window.showInformationMessage(vscode.l10n.t("No query history yet."));
        return;
      }

      const items = entries.map((entry) => {
        const time = entry.executedAt.toLocaleString("en-US", {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
        });

        const status = entry.error ? "$(error)" : "$(check)";
        const sqlOneLine = entry.sql.replace(/\s+/g, " ").trim();
        const sqlTruncated =
          sqlOneLine.length > 80
            ? sqlOneLine.substring(0, 80) + "..."
            : sqlOneLine;

        let detail = `${time} · ${entry.databaseName}`;
        if (entry.error) {
          detail += ` · Error`;
        } else if (entry.rowCount !== null) {
          const duration =
            entry.durationMs < 1000
              ? `${Math.round(entry.durationMs)}ms`
              : `${(entry.durationMs / 1000).toFixed(1)}s`;
          detail += ` · ${entry.rowCount.toLocaleString()} rows · ${duration}`;
        }

        return {
          label: `${status} ${sqlTruncated}`,
          description: entry.databaseName,
          detail,
          entry,
        };
      });

      const selected = await vscode.window.showQuickPick(items, {
        placeHolder: vscode.l10n.t("Type to search query history..."),
        matchOnDescription: true,
        matchOnDetail: true,
        title: vscode.l10n.t("Search Query History"),
      });

      if (!selected) {
        return;
      }

      // Offer actions on the selected entry
      const action = await vscode.window.showQuickPick(
        [
          { label: vscode.l10n.t("$(play) Run Again"), action: "run" },
          { label: vscode.l10n.t("$(go-to-file) Open in Editor"), action: "open" },
          { label: vscode.l10n.t("$(copy) Copy SQL"), action: "copy" },
        ],
        { placeHolder: vscode.l10n.t("What would you like to do with this query?") },
      );

      if (!action) {
        return;
      }

      switch (action.action) {
        case "run": {
          try {
            const pageSize = getPageSize();
            const result = await db.executeQuery(selected.entry.sql, pageSize);
            showResultsPanel(
              result,
              context,
              `history-${selected.entry.id}`,
              pageSize,
              getMaxCopyRows(),
            );

            const dbName = await getCurrentDatabase(async (s) => ({
              rows: await db.query(s),
            }));
            const lastStmt = result.statements[result.statements.length - 1];
            await getHistoryService().addEntry({
              sql: selected.entry.sql,
              executedAt: new Date(),
              durationMs: result.totalExecutionTime,
              rowCount: lastStmt?.meta.totalRows || 0,
              columnCount: lastStmt?.meta.columns.length || 0,
              error: null,
              databaseName: dbName,
              sourceFile: null,
            });
          } catch (error) {
            vscode.window.showErrorMessage(vscode.l10n.t("Query failed: {0}", String(error)));
          }
          break;
        }
        case "open": {
          const doc = await vscode.workspace.openTextDocument({
            content: selected.entry.sql,
            language: "sql",
          });
          await vscode.window.showTextDocument(doc);
          break;
        }
        case "copy": {
          await vscode.env.clipboard.writeText(selected.entry.sql);
          vscode.window.showInformationMessage(vscode.l10n.t("SQL copied to clipboard"));
          break;
        }
      }
    },
  );

  const historyRunAgainCmd = vscode.commands.registerCommand(
    "f4dataprqt.history.runAgain",
    async (node: HistoryNode) => {
      if (node.type !== "query" || !node.entry) {
        return;
      }

      try {
        const pageSize = getPageSize();
        const result = await db.executeQuery(node.entry.sql, pageSize);
        showResultsPanel(
          result,
          context,
          `history-${node.entry.id}`,
          pageSize,
          getMaxCopyRows(),
        );

        // Update history with new execution
        const dbName = await getCurrentDatabase(async (s) => ({
          rows: await db.query(s),
        }));
        const lastStmt = result.statements[result.statements.length - 1];
        await getHistoryService().addEntry({
          sql: node.entry.sql,
          executedAt: new Date(),
          durationMs: result.totalExecutionTime,
          rowCount: lastStmt?.meta.totalRows || 0,
          columnCount: lastStmt?.meta.columns.length || 0,
          error: null,
          databaseName: dbName,
          sourceFile: null,
        });
      } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t("Query failed: {0}", String(error)));
      }
    },
  );

  const historyOpenInEditorCmd = vscode.commands.registerCommand(
    "f4dataprqt.history.openInEditor",
    async (node: HistoryNode) => {
      if (node.type !== "query" || !node.entry) {
        return;
      }

      const doc = await vscode.workspace.openTextDocument({
        content: node.entry.sql,
        language: "sql",
      });
      await vscode.window.showTextDocument(doc);
    },
  );

  const historyCopySqlCmd = vscode.commands.registerCommand(
    "f4dataprqt.history.copySql",
    async (node: HistoryNode) => {
      if (node.type !== "query" || !node.entry) {
        return;
      }

      await vscode.env.clipboard.writeText(node.entry.sql);
      vscode.window.showInformationMessage(vscode.l10n.t("SQL copied to clipboard"));
    },
  );

  const historyDeleteCmd = vscode.commands.registerCommand(
    "f4dataprqt.history.delete",
    async (node: HistoryNode) => {
      if (node.type !== "query" || !node.entry) {
        return;
      }

      await getHistoryService().deleteEntry(node.entry.id);
    },
  );

  const historyClearAllCmd = vscode.commands.registerCommand(
    "f4dataprqt.history.clearAll",
    async () => {
      const clear = vscode.l10n.t("Clear");
      const confirm = await vscode.window.showWarningMessage(
        vscode.l10n.t("Clear all query history?"),
        { modal: true },
        clear,
      );

      if (confirm === clear) {
        await getHistoryService().clearAll();
        vscode.window.showInformationMessage(vscode.l10n.t("Query history cleared"));
      }
    },
  );

  // ============================================
  // Extensions Explorer
  // ============================================

  const extensionsExplorer = new ExtensionsExplorer(async (sql: string) => {
    const rows = await db.query(sql);
    return { rows };
  });

  const extensionsTreeView = vscode.window.createTreeView("f4dataprqt.extensions", {
    treeDataProvider: extensionsExplorer,
  });

  const extensionsRefreshCmd = vscode.commands.registerCommand(
    "f4dataprqt.extensions.refresh",
    () => {
      extensionsExplorer.refresh();
    },
  );

  const extensionsAddCmd = vscode.commands.registerCommand(
    "f4dataprqt.extensions.add",
    async () => {
      // Reuse the existing manageExtensions logic
      await showExtensionsQuickPick(db);
      extensionsExplorer.refresh();
    },
  );

  const extensionsLoadCmd = vscode.commands.registerCommand(
    "f4dataprqt.extensions.load",
    async (node: ExtensionNode) => {
      if (node.type !== "extension") {
        return;
      }
      try {
        await installAndLoadExtension((sql) => db.run(sql), node.name);
        vscode.window.showInformationMessage(vscode.l10n.t("Loaded extension: {0}", node.name));
        extensionsExplorer.refresh();
      } catch (error) {
        vscode.window.showErrorMessage(
          vscode.l10n.t("Failed to load extension {0}: {1}", node.name, String(error)),
        );
      }
    },
  );

  const extensionsAddToAutoLoadCmd = vscode.commands.registerCommand(
    "f4dataprqt.extensions.addToAutoLoad",
    async (node: ExtensionNode) => {
      if (node.type !== "extension") {
        return;
      }
      await addExtensionToAutoLoad(node.name);
      vscode.window.showInformationMessage(vscode.l10n.t("Added {0} to auto-load.", node.name));
      extensionsExplorer.refresh();
    },
  );

  const extensionsRemoveFromAutoLoadCmd = vscode.commands.registerCommand(
    "f4dataprqt.extensions.removeFromAutoLoad",
    async (node: ExtensionNode) => {
      if (node.type !== "extension") {
        return;
      }
      await removeExtensionFromAutoLoad(node.name);
      vscode.window.showInformationMessage(
        vscode.l10n.t("Removed {0} from auto-load.", node.name),
      );
      extensionsExplorer.refresh();
    },
  );

  // Register SQL CodeLens provider for run actions
  setGetCurrentDatabase(() => currentDatabase);
  setGetCachedResultsForDoc(getCachedResultsForDoc);
  codeLensProvider = registerSqlCodeLens(context);

  // Register virtual document provider for peek results
  const resultDocProvider = new ResultDocumentProvider();
  const resultDocRegistration =
    vscode.workspace.registerTextDocumentContentProvider(
      RESULTS_SCHEME,
      resultDocProvider,
    );
  context.subscriptions.push(resultDocRegistration);

  // Register SQL formatting provider (Format Document / Format Selection)
  registerSqlFormatter(context);

  // Register Data File Editor (parquet, csv, json viewer)
  const dataFileProvider = new DataFileEditorProvider(context);
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      DataFileEditorProvider.viewType,
      dataFileProvider,
      {
        supportsMultipleEditorsPerDocument: false,
        webviewOptions: { retainContextWhenHidden: true },
      },
    ),
  );

  // Register Table Editor (database table/view overview)
  context.subscriptions.push(
    vscode.workspace.registerFileSystemProvider(
      "f4dataprqt-table",
      new TableFileSystemProvider(),
      { isReadonly: true },
    ),
  );
  const tableEditorProvider = new TableEditorProvider(context);
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      TableEditorProvider.viewType,
      tableEditorProvider,
      {
        supportsMultipleEditorsPerDocument: false,
        webviewOptions: { retainContextWhenHidden: true },
      },
    ),
  );

  // Sync editor associations on activation and when settings change
  syncEditorAssociations().catch((err) =>
    console.error("🦆 Failed to sync editor associations:", err),
  );
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (GRID_SETTINGS.some((key) => e.affectsConfiguration(`f4dataprqt.${key}`))) {
        postToAllResultsPanels({ type: "gridSettings", settings: gridSettings() });
      }
      if (e.affectsConfiguration("f4dataprqt.fileViewer")) {
        syncEditorAssociations().catch((err) =>
          console.error("🦆 Failed to sync editor associations:", err),
        );
      }
    }),
  );

  // Register "Go to Source" command for results panel
  const goToSourceCmd = vscode.commands.registerCommand(
    "f4dataprqt.results.goToSource",
    async () => {
      const sourceUri = getActiveResultsSourceUri();
      if (sourceUri) {
        try {
          // First check if there's already a visible editor for this file
          const existingEditor = vscode.window.visibleTextEditors.find(
            (editor) => editor.document.uri.toString() === sourceUri.toString(),
          );

          if (existingEditor) {
            // Reveal the existing editor
            await vscode.window.showTextDocument(existingEditor.document, {
              viewColumn: existingEditor.viewColumn,
              preserveFocus: false,
            });
          } else {
            // Open the document (will reuse existing tab if any)
            const doc = await vscode.workspace.openTextDocument(sourceUri);
            await vscode.window.showTextDocument(doc, { preserveFocus: false });
          }
        } catch (error) {
          vscode.window.showErrorMessage(
            vscode.l10n.t("Could not open source file: {0}", String(error)),
          );
        }
      } else {
        // No source file - create a new untitled document with the SQL
        const queries = getActiveResultsQueries();
        if (queries.length > 0) {
          const sql = queries.join(";\n\n") + ";";
          const doc = await vscode.workspace.openTextDocument({
            language: "sql",
            content: sql,
          });
          await vscode.window.showTextDocument(doc, { preserveFocus: false });
        } else {
          vscode.window.showInformationMessage(
            vscode.l10n.t("No source file associated with this results panel"),
          );
        }
      }
    },
  );

  context.subscriptions.push(
    executeCmd,
    runStatementCmd,
    runStatementAtCursorCmd,
    peekResultsCmd,
    selectDbCmd,
    manageExtCmd,
    queryFileCmd,
    copyQueryCmd,
    summarizeFileCmd,
    completionProvider,
    treeView,
    explorerRefreshCmd,
    resultsCopySelectionCmd,
    explorerSelectTop100Cmd,
    explorerDescribeCmd,
    explorerSummarizeCmd,
    explorerViewDefinitionCmd,
    explorerOpenOverviewCmd,
    explorerCopyNameCmd,
    explorerSelectColumnCmd,
    explorerDropCmd,
    explorerHideSchemaCmd,
    explorerShowHiddenSchemasCmd,
    explorerFindTableCmd,
    explorerCopyAsInsertCmd,
    explorerCopyAsCreateCmd,
    explorerUseDatabaseCmd,
    explorerAttachDatabaseCmd,
    explorerDetachDatabaseCmd,
    explorerReloadDatabaseCmd,
    explorerReattachDatabaseCmd,
    explorerForgetDatabaseCmd,
    explorerNewSchemaCmd,
    explorerNewTableCmd,
    explorerNewViewCmd,
    historyTreeView,
    historyRefreshCmd,
    historySearchCmd,
    historyRunAgainCmd,
    historyOpenInEditorCmd,
    historyCopySqlCmd,
    historyDeleteCmd,
    historyClearAllCmd,
    extensionsTreeView,
    extensionsRefreshCmd,
    extensionsAddCmd,
    extensionsLoadCmd,
    extensionsAddToAutoLoadCmd,
    extensionsRemoveFromAutoLoadCmd,
    goToSourceCmd,
  );
}

/**
 * Cache executed statement results for the peek preview feature.
 * Uses parseSqlStatements to compute offsets that exactly match the CodeLens
 * provider's offsets (since both use the same parser).
 */
function cacheStatementsForPeek(
  document: vscode.TextDocument,
  sql: string,
  baseOffset: number,
  statements: Array<{
    meta: import("./services/duckdb").StatementCacheMeta;
    page: import("./services/duckdb").PageData;
  }>,
): void {
  const docUri = document.uri.toString();

  // Use the same parser as CodeLens to guarantee matching offsets
  const parsed = parseSqlStatements(sql);

  // Pair results with parsed statements by index
  const count = Math.min(parsed.length, statements.length);
  for (let i = 0; i < count; i++) {
    const startOffset = baseOffset + parsed[i].startOffset;
    cacheResult(docUri, startOffset, statements[i].meta, statements[i].page);
  }
}

export async function deactivate() {
  disposeDecorations();
  disposeAllPanels();
  await disposeDuckDBService();
}

/**
 * Race a promise against a timeout. Rejects with a timeout error if
 * the promise doesn't settle within `ms`. Does NOT cancel the
 * underlying work (the promise keeps running in the background).
 */
function withTimeout<T>(
  p: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/**
 * Auto-attach databases from workspace settings.
 *
 * Each attach runs in parallel on its own throwaway connection, wrapped
 * in a timeout. A stuck attach (e.g. remote Postgres while off VPN)
 * therefore cannot block:
 *   - other attaches
 *   - the main connection (autocomplete, file viewers, queries)
 *   - extension activation
 *
 * Only attaches databases that were attached last session (attached !== false).
 */
async function autoAttachDatabases(
  db: ReturnType<typeof getDuckDBService>,
  onAttachStateChanged: () => void,
): Promise<void> {
  const config = getWorkspaceConfig();
  const databases = config.get<DatabaseConfig[]>("databases", []);
  const defaultDb = config.get<string>("defaultDatabase", "memory");
  const timeoutMs = Math.max(
    1000,
    config.get<number>("autoAttachTimeoutMs", 10000),
  );

  if (databases.length === 0) {
    return;
  }

  const workspaceRoot =
    vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";

  const results = await Promise.all(
    databases.map((dbConfig) =>
      attachSingleDatabase(
        db,
        dbConfig,
        workspaceRoot,
        timeoutMs,
        onAttachStateChanged,
      ),
    ),
  );

  let attachedCount = 0;
  let skippedCount = 0;
  for (const status of results) {
    if (status === "attached") {
      attachedCount++;
    } else if (status === "skipped") {
      skippedCount++;
    }
  }

  // Switch to default database (only if it was successfully attached)
  if (defaultDb && defaultDb !== "memory") {
    try {
      await switchDatabase(async (sql) => db.run(sql), defaultDb);
      currentDatabase = defaultDb;
      onAttachStateChanged();
    } catch (error) {
      // Default database might not be attached (timeout, unreachable, etc.)
      console.log(
        `🦆 Could not switch to default database "${defaultDb}": ${error}`,
      );
    }
  }

  if (attachedCount > 0 || skippedCount > 0) {
    console.log(
      `🦆 Auto-attached ${attachedCount} database(s), skipped ${skippedCount}`,
    );
  }
}

type AttachStatus = "attached" | "skipped" | "failed";

/**
 * Attach a single database on its own throwaway connection so a slow
 * attach (e.g. remote Postgres) doesn't block the main connection.
 */
async function attachSingleDatabase(
  db: ReturnType<typeof getDuckDBService>,
  dbConfig: DatabaseConfig,
  workspaceRoot: string,
  timeoutMs: number,
  onAttachStateChanged: () => void,
): Promise<AttachStatus> {
  if (dbConfig.attached === false) {
    console.log(`🦆 Skipping "${dbConfig.alias}" (was detached)`);
    return "skipped";
  }

  // Validate config before doing any async work
  if (dbConfig.type === "file" && !dbConfig.path) {
    vscode.window.showWarningMessage(
      vscode.l10n.t("DuckDB: Database \"{0}\" missing path", dbConfig.alias),
    );
    return "failed";
  }
  if (dbConfig.type === "manual" && !dbConfig.sql) {
    vscode.window.showWarningMessage(
      vscode.l10n.t("DuckDB: Database \"{0}\" missing sql", dbConfig.alias),
    );
    return "failed";
  }

  // For file databases, check existence up front — cheaper than waiting
  // on ATTACH to fail, and lets us give a precise error message.
  let resolvedFilePath: string | undefined;
  if (dbConfig.type === "file" && dbConfig.path) {
    resolvedFilePath = path.isAbsolute(dbConfig.path)
      ? dbConfig.path
      : path.resolve(workspaceRoot, dbConfig.path);
    try {
      await vscode.workspace.fs.stat(vscode.Uri.file(resolvedFilePath));
    } catch {
      vscode.window.showErrorMessage(
        vscode.l10n.t("DuckDB: Database file not found: {0}", dbConfig.path),
      );
      await updateDatabaseAttachedState(dbConfig.alias, false);
      return "failed";
    }
  }

  let conn: { run: (sql: string) => Promise<void>; close: () => void };
  try {
    conn = await db.createConnection();
  } catch (error) {
    vscode.window.showErrorMessage(
      vscode.l10n.t("DuckDB: Failed to open connection for \"{0}\": {1}", dbConfig.alias, String(error)),
    );
    return "failed";
  }

  try {
    const attachTask = (async () => {
      switch (dbConfig.type) {
        case "memory":
          if (dbConfig.alias && dbConfig.alias !== "memory") {
            await conn.run(`ATTACH ':memory:' AS "${dbConfig.alias}"`);
          }
          break;

        case "file": {
          const mode = dbConfig.readOnly ? " (READ_ONLY)" : "";
          const escapedPath = (resolvedFilePath as string).replace(/'/g, "''");
          await conn.run(
            `ATTACH '${escapedPath}' AS "${dbConfig.alias}"${mode}`,
          );
          break;
        }

        case "manual":
          await conn.run(dbConfig.sql as string);
          break;

        default:
          throw new Error(`Unknown database type: ${dbConfig.type}`);
      }
    })();

    await withTimeout(
      attachTask,
      timeoutMs,
      `__attach_timeout__:${dbConfig.alias}`,
    );

    onAttachStateChanged();
    return "attached";
  } catch (error) {
    const errMessage = error instanceof Error ? error.message : String(error);
    const isTimeout = errMessage.startsWith("__attach_timeout__:");

    const message = isTimeout
      ? vscode.l10n.t(
          "DuckDB: Auto-attach timed out for \"{0}\" after {1}ms (check VPN/network). Marked as detached.",
          dbConfig.alias,
          timeoutMs,
        )
      : vscode.l10n.t(
          "DuckDB: Failed to attach \"{0}\": {1}",
          dbConfig.alias,
          errMessage,
        );

    // Non-blocking notification with a Retry affordance.
    const retry = vscode.l10n.t("Retry");
    const openSettings = vscode.l10n.t("Open Settings");
    vscode.window
      .showWarningMessage(message, retry, openSettings)
      .then((choice) => {
        if (choice === retry) {
          vscode.commands.executeCommand("f4dataprqt.selectDatabase");
        } else if (choice === openSettings) {
          vscode.commands.executeCommand(
            "workbench.action.openSettings",
            "f4dataprqt.databases",
          );
        }
      });

    await updateDatabaseAttachedState(dbConfig.alias, false);
    onAttachStateChanged();
    return "failed";
  } finally {
    conn.close();
  }
}

interface DatabaseConfig {
  alias: string;
  type: "memory" | "file" | "manual";
  path?: string;
  readOnly?: boolean;
  sql?: string;
  attached?: boolean; // Attach on startup based on last state (default true)
}

/**
 * Auto-load extensions from workspace settings
 */
async function autoLoadExtensions(
  db: ReturnType<typeof getDuckDBService>,
): Promise<void> {
  const extensions = getAutoLoadExtensions();

  if (extensions.length === 0) {
    return;
  }

  const runFn = (sql: string) => db.run(sql);
  let loadedCount = 0;

  for (const ext of extensions) {
    try {
      await installAndLoadExtension(runFn, ext);
      loadedCount++;
    } catch (error) {
      vscode.window.showWarningMessage(
        vscode.l10n.t("DuckDB: Failed to load extension \"{0}\": {1}", ext, String(error)),
      );
    }
  }

  if (loadedCount > 0) {
    console.log(`🦆 Auto-loaded ${loadedCount} extension(s)`);
  }
}

/**
 * Show quick pick for managing extensions
 */
async function showExtensionsQuickPick(
  db: ReturnType<typeof getDuckDBService>,
): Promise<void> {
  const enabledExtensions = getAutoLoadExtensions();

  // Get currently loaded extensions
  let loadedExtensions: string[] = [];
  try {
    loadedExtensions = await getLoadedExtensionsFromService((sql) =>
      db.query(sql),
    );
  } catch {
    // Ignore errors
  }

  // Build items with checkmarks for enabled ones
  const items: (vscode.QuickPickItem & { action: string; extName?: string })[] =
    [
      {
        label: vscode.l10n.t("Currently enabled extensions"),
        kind: vscode.QuickPickItemKind.Separator,
        action: "none",
      },
    ];

  if (enabledExtensions.length === 0) {
    items.push({ label: vscode.l10n.t("  (none configured)"), action: "none" });
  } else {
    for (const ext of enabledExtensions) {
      const isLoaded = loadedExtensions.includes(ext);
      items.push({
        label: `$(check) ${ext}`,
        description: isLoaded ? "loaded" : "will load on restart",
        action: "remove",
        extName: ext,
      });
    }
  }

  items.push(
    { label: "", kind: vscode.QuickPickItemKind.Separator, action: "none" },
    {
      label: vscode.l10n.t("Add Extension"),
      kind: vscode.QuickPickItemKind.Separator,
      action: "none",
    },
  );

  // Translated descriptions (COMMON_EXTENSIONS keeps the English ones; the
  // service has no access to vscode.l10n).
  const descriptions: Record<string, string> = {
    httpfs: vscode.l10n.t("HTTP/S3 file system support"),
    postgres: vscode.l10n.t("PostgreSQL database connector"),
    mysql: vscode.l10n.t("MySQL database connector"),
    sqlite: vscode.l10n.t("SQLite database connector"),
    json: vscode.l10n.t("JSON file support"),
    parquet: vscode.l10n.t("Parquet file support"),
    excel: vscode.l10n.t("Excel file support (.xlsx)"),
    spatial: vscode.l10n.t("Geospatial functions and types"),
    fts: vscode.l10n.t("Full-text search"),
    iceberg: vscode.l10n.t("Apache Iceberg support"),
    delta: vscode.l10n.t("Delta Lake support"),
    aws: vscode.l10n.t("AWS credentials and services"),
    azure: vscode.l10n.t("Azure Blob Storage support"),
    cache_httpfs: vscode.l10n.t("Local caching for HTTP/S3 requests (community)"),
  };

  // Add common extensions (excluding already enabled)
  for (const ext of COMMON_EXTENSIONS) {
    if (!enabledExtensions.includes(ext.name)) {
      items.push({
        label: ext.name,
        description: descriptions[ext.name] ?? ext.description,
        action: "add",
        extName: ext.name,
      });
    }
  }

  items.push({
    label: vscode.l10n.t("$(edit) Other..."),
    description: vscode.l10n.t("Enter a custom extension name"),
    action: "custom",
  });

  const selected = await vscode.window.showQuickPick(items, {
    placeHolder: vscode.l10n.t("🦆 Manage Extensions"),
  });

  if (!selected || selected.action === "none") {
    return;
  }

  const runFn = (sql: string) => db.run(sql);

  switch (selected.action) {
    case "add": {
      if (selected.extName) {
        await addExtensionToAutoLoad(selected.extName);
        // Try to load immediately
        try {
          await installAndLoadExtension(runFn, selected.extName);
          vscode.window.showInformationMessage(
            vscode.l10n.t("🦆 Loaded extension: {0}", selected.extName),
          );
        } catch (error) {
          vscode.window.showErrorMessage(vscode.l10n.t("Failed to load extension: {0}", String(error)));
        }
      }
      break;
    }

    case "remove": {
      if (selected.extName) {
        await removeExtensionFromAutoLoad(selected.extName);
        vscode.window.showInformationMessage(
          vscode.l10n.t("🦆 Removed extension: {0} (restart to unload)", selected.extName),
        );
      }
      break;
    }

    case "custom": {
      const extName = await vscode.window.showInputBox({
        prompt: vscode.l10n.t("Enter extension name"),
        placeHolder: vscode.l10n.t("e.g., httpfs, postgres, spatial"),
      });
      if (extName) {
        await addExtensionToAutoLoad(extName);
        try {
          await installAndLoadExtension(runFn, extName);
          vscode.window.showInformationMessage(
            vscode.l10n.t("🦆 Loaded extension: {0}", extName),
          );
        } catch (error) {
          vscode.window.showErrorMessage(vscode.l10n.t("Failed to load extension: {0}", String(error)));
        }
      }
      break;
    }
  }
}

/**
 * Update the status bar with current database info
 */
function updateStatusBar() {
  const displayName =
    currentDatabase === "memory" ? ":memory:" : currentDatabase;
  statusBarItem.text = `$(database) ${displayName}`;
  statusBarItem.tooltip = vscode.l10n.t("DuckDB: {0}\nClick to switch database", displayName);

  // Also refresh CodeLens to show updated database
  codeLensProvider?.refresh();
}

interface DatabasePickItem extends vscode.QuickPickItem {
  action:
    | "switch"
    | "create"
    | "attach"
    | "reattach"
    | "detach"
    | "forget"
    | "manual"
    | "none";
  databaseName?: string;
}
