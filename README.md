# 🦆 f4data parquet — DuckDB for VS Code

[![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/yves0003.f4dataparq?label=VS%20Code%20Marketplace)](https://marketplace.visualstudio.com/items?itemName=yves0003.f4dataparq)

> Fork of [ChuckJonas/duckdb-vscode](https://github.com/ChuckJonas/duckdb-vscode), distributed under the MIT license.

> An unofficial DuckDB extension for Visual Studio Code. Query CSV, Parquet, JSON, and Excel files directly. Connect to `.duckdb`, S3, Postgres, Google Sheets and more.

![Query Parquet files directly](https://raw.githubusercontent.com/yves0003/duckdb-vscode/main/resources/query-parquet.gif)

![Live Preview](https://raw.githubusercontent.com/yves0003/duckdb-vscode/main/resources/live-preview-demo.gif)

![Database Explorer](https://raw.githubusercontent.com/yves0003/duckdb-vscode/main/resources/database-explorer.gif)


## Overview

This extension brings DuckDB directly into VS Code with a focus on creating a productive "DuckDB workspace". Write and execute SQL queries, view results with column statistics, explore database schemas, and manage multiple database connections.

### How It Works

All queries execute using the [DuckDB Node API](https://www.npmjs.com/package/@duckdb/node-api) embedded in VS Code. By default, queries run against an in-memory database that resets when VS Code closes. You can attach persistent `.duckdb` files or connect to remote sources like Postgres, S3, or Google Sheets.

Performance Note: When you execute a query, the extension copies the result into an in-memory temporary table to enable sorting, filtering, and exporting. It is written to disk only when it exceeds `memoryLimit`. Results stream into the viewport via infinite scroll — only the visible rows are in the DOM. For large datasets, DuckDB will spill to disk automatically — see [Memory & Performance](#memory--performance) settings if you run into limits.

## Features

### SQL Execution

- **Execute queries** — `Cmd+Enter` (Mac) / `Ctrl+Enter` (Windows)
- **Run individual statements** — CodeLens "Run" buttons above each SQL statement
- **SQL autocomplete** — Table names, columns, functions, and keywords. Can be disabled in settings.
- **SQL formatting** — Format Document and Format Selection support with configurable keyword casing, indentation style, and logical operator placement
- **Inline diagnostics** — Success confirmations with execution time and error messages shown inline after each statement

### File Integration

- **Auto-open data files** — `.parquet`, `.csv`/`.tsv`, and `.xlsx` files open directly in the DuckDB data viewer with infinite scroll, sorting, filtering, and export. No more "binary file" errors for Parquet!
- **Excel support** — `.xlsx` workbooks with multiple sheets show a sheet picker with column previews; click any sheet to explore it. The DuckDB `excel` extension is auto-installed on first use.
- **JSON/JSONL support** — `.json`, `.jsonl`, and `.ndjson` available via **right-click → Open With… → DuckDB Data Viewer**
- **Configurable** — Each file type can be toggled via `f4dataprqt.fileViewer.*` settings
- **Right-click to query** — Select files in Explorer → "DuckDB: Query File" to open a SQL editor with `SELECT * FROM '{file}'`
- **Summarize files** — Quick data profiling with SUMMARIZE

### Results Table

- **Virtualized infinite scroll** — Handle millions of rows efficiently; only visible rows live in the DOM
- **Quick Column sorting** — Click headers to sort ASC/DESC
- **Quick Column filtering** — Filter by values, ranges, or patterns
- **Move columns** — Drag a column header, or a row of the columns panel, to change the display order. Only the view changes: nothing is re-queried, and exports keep the file's order. "order: modified" in the stats bar (or "Reset order" in the columns panel) restores the original order.
- **Hide columns** — In the columns panel, the eye icon of a column hides it from the grid (it stays listed, dimmed); "Show all" brings every column back, and the `cols` counter shows `47 / 50` while some are hidden. Copies leave hidden columns out; exports keep every column. For a lasting choice of columns and order, save a query with the columns you want (`SELECT b, a, d FROM …`).
- **Cross with another column** — In the columns panel, open a column and pick a column in **Cross with**, above its distinct values (columns that look like its partner, such as `code_produit` / `lib_produit`, are suggested first). The distinct values then count the rows per value of the first column, and a value with several values of the other column shows how many in parentheses, e.g. `DTI (3)`: click it to see them with their counts and share. A value with a single partner shows it directly: `LTV — Loan To Value`. The ✕ next to "Distinct values" stops crossing. Numeric columns are left out by default (neither crossed nor offered to cross with); turn on `f4dataprqt.fileViewer.crossNumericColumns` for codes stored as numbers. Filters apply. The 500 largest values are listed, with up to 100 values of the other column each.
- **Numbers without separators, per column** — For codes or identifiers stored as numbers, open the column in the columns panel and untick "Thousands separators in the grid" (shown while `numberFormat` is `grouped`).
- **Cell selection** — Click, Shift+click for ranges, copy to clipboard
- **Cell expansion & editing** — Double-click to view full values (JSON syntax highlighted), or, with `f4dataprqt.fileViewer.enableEditing` turned on, edit and save back to the source file (parquet, csv, json, etc.)
- **Editable SQL** — "View SQL" modals are now editors: tweak and press ⌘↵ to re-run
- **Export options** — CSV, Parquet, JSON, JSONL, or open in new tab

### Column Statistics

- **On demand** — Nothing is computed when a file opens; generate stats for one column from its header, or for all columns from the columns panel
- **Top values** — Most frequent values for string columns
- **Descriptive stats** — Min, max, mean, percentiles, null counts
- **Distribution histograms** — Visual distribution for numeric columns

### Database Explorer

- **Manage databases** — Create, attach, and switch between databases
- **Status bar selector** — Quick database switching
- **Schema browser** — Databases → Schemas → Tables/Views → Columns
- **Quick actions** — Select Top Rows, DESCRIBE, SUMMARIZE, View Definition, Drop Table

### Inline Peek Results

- **Peek results** — CodeLens "Peek" button above each statement opens an inline preview without leaving the editor
- **Execute on demand** — Peek runs the query automatically if no cached results exist
- **Live preview mode** — Optionally auto-refreshes results as you type (off by default, enable with `f4dataprqt.peekResults.livePreview`)

> **Important: Remote Data Sources & Live Preview**
>
> If your queries reference remote sources (HTTP URLs, S3, GCS, Azure), **live preview can cause excessive network requests** since it re-executes the query on every keystroke (debounced). This also applies to indirect remote access through views, attached remote databases, or table functions that wrap remote sources — cases the extension cannot always detect automatically.
>
> **Strongly recommended:** Install the [`cache_httpfs`](https://duckdb.org/community_extensions/extensions/cache_httpfs) community extension to cache HTTP responses locally:
>
> ```sql
> INSTALL cache_httpfs FROM community;
> LOAD cache_httpfs;
> ```
>
> Or add it to your workspace auto-load setting:
>
> ```json
> { "f4dataprqt.extensions.autoLoad": ["cache_httpfs"] }
> ```
>
> The extension will prompt you to install `cache_httpfs` if it detects remote URLs in your SQL, but it cannot detect all cases (e.g., views over remote tables, attached remote databases). If you work with remote data, enable `cache_httpfs` proactively.

### Extensions

- **Managed extensions** — View, install, load, and configure extensions
- **Auto-load on startup** — Configured extensions install and load automatically
- **Context-aware actions** — Right-click to load, add/remove from auto-load

### Query History

- **Automatic tracking** — All queries saved with metadata
- **Re-run queries** — Click to execute again
- **Open in editor** — Edit and modify past queries
- **Optional persistence** — Save to `.vscode/f4dataprqt-history.db`

---

## Settings

Configure in `.vscode/settings.json` or VS Code Settings UI.

> Settings and commands use the `f4dataprqt.*` prefix, so this extension can be installed alongside the original DuckDB extension.

### Database Configuration

#### `f4dataprqt.databases`

Databases to auto-attach on startup.

```json
{
  "f4dataprqt.databases": [
    {
      "alias": "analytics",
      "type": "file",
      "path": "./data/analytics.duckdb",
      "readOnly": false,
      "attached": true
    },
    {
      "alias": "s3_data",
      "type": "file",
      "path": "s3://bucket/path/to/data.duckdb",
      "readOnly": true,
      "attached": true
    },
    {
      "alias": "postgres_mirror",
      "type": "manual",
      "sql": "ATTACH 'postgres://user:pass@host/db' AS postgres_mirror (TYPE postgres, READ_ONLY)"
    }
  ]
}
```

| Property   | Type                                 | Description                                        |
| ---------- | ------------------------------------ | -------------------------------------------------- |
| `alias`    | string                               | Database name to use in queries                    |
| `type`     | `"memory"` \| `"file"` \| `"manual"` | Database type                                      |
| `path`     | string                               | Path to .duckdb file (for `file` type)             |
| `readOnly` | boolean                              | Open in read-only mode (default: `false`)          |
| `attached` | boolean                              | Auto-attach on startup (default: `true`)           |
| `sql`      | string                               | Raw ATTACH statement (for `manual` type)           |

#### `f4dataprqt.defaultDatabase`

Database to USE after attaching (default: `"memory"`).

#### `f4dataprqt.extensions.autoLoad`

Extensions to automatically install and load on startup.

```json
{
  "f4dataprqt.extensions.autoLoad": ["httpfs", "parquet", "json", "postgres"]
}
```

### Inline Preview

#### `f4dataprqt.peekResults.livePreview`

Enable live preview mode (default: `false`). When enabled, peeking a statement will auto-refresh results as you type. **See the warning above about remote data sources.**

#### `f4dataprqt.peekResults.maxRows`

Maximum rows in the peek preview (default: `50`, range: 5–500).

#### `f4dataprqt.peekResults.debounceMs`

Debounce delay in ms for live preview (default: `600`, range: 200–5000). Higher values reduce query frequency.

### Data File Viewer

#### `f4dataprqt.fileViewer.parquet`

Automatically open `.parquet` files with the DuckDB data viewer (default: `true`).

#### `f4dataprqt.fileViewer.csv`

Automatically open `.csv` and `.tsv` files with the DuckDB data viewer (default: `false`). When off, open a file with **right-click → Open With… → DuckDB Data Viewer**.

#### `f4dataprqt.fileViewer.json`

Automatically open `.jsonl` and `.ndjson` files with the DuckDB data viewer (default: `false`). Plain `.json` files are always available via **Open With…** but are never auto-opened to avoid disrupting config files.

#### `f4dataprqt.fileViewer.excel`

Automatically open `.xlsx` files with the DuckDB data viewer (default: `false`). For workbooks with multiple sheets, a sheet picker is shown first. Requires the DuckDB `excel` extension, which is auto-installed on first use.

#### `f4dataprqt.fileViewer.fontSize`

Font size in pixels of the data grid, in the data viewer and in query results (default: `10`). Set it to `0` to use the editor font size. Open grids update immediately.

#### `f4dataprqt.fileViewer.cellPaddingVertical` / `f4dataprqt.fileViewer.cellPaddingHorizontal`

Space in pixels around the value in each grid cell: above and below (default: `2`) and left and right (default: `6`). Raise them for a more spacious grid. Open grids update immediately.

#### `f4dataprqt.fileViewer.statsDecimals`

Maximum number of digits after the decimal point in column stats: min, max, percentiles, mean, standard deviation and sum (default: `2`, range: 0–10). Open panels update immediately.

#### `f4dataprqt.fileViewer.crossNumericColumns`

Offer **Cross with** for numeric columns in the columns panel, and list numeric columns among the columns to cross with (default: `false`). Crossing with amounts or measures gives one value per number, hence off by default; turn it on for codes stored as numbers. Open panels update immediately.

#### `f4dataprqt.fileViewer.numberFormat`

How numbers are shown in the data grid:

| Value | Display |
|-------|---------|
| `grouped` (default) | Thousands separators from 10,000 on, with the separators of VS Code's display language: `1,234,567.89` in English, `1 234 567,89` in French. 4-digit numbers such as years stay as they are (`2024`). |
| `raw` | Numbers as stored: `1234567.89`. |

Up to 6 decimals are shown either way. Copied cells always keep the raw value, so they paste correctly into a spreadsheet or a query; filters and exports are not affected. Open grids update immediately.

#### `f4dataprqt.fileViewer.openMode`

Landing view when opening a data file (default: `"data"`).

| Value    | Description                                                                                   |
| -------- | --------------------------------------------------------------------------------------------- |
| `data`   | Jump straight into rows, streamed into the viewport via infinite scroll. Parquet files are read directly from disk; CSV, JSON and Excel are copied into a DuckDB temp table first. |
| `schema` | Show column metadata first. Pick columns and a row count, then click "Select" to load rows on demand. |

> **Large Parquet files open instantly.** They are not copied: each page is read straight from the file (≈0.1 s for 7 million rows, even deep in the file). Sorting or filtering builds a small index of matching row numbers once (under a second for 7 million rows), then each page is fetched by row number. When `enableEditing` is on, Parquet files are copied into a temp table like other formats, because edits need the copy.
>
> **Large CSV / JSON / Excel files** are copied into a temp table (text formats have no index, so reading deep pages directly would re-parse the whole file each time). DuckDB spills to disk past `memoryLimit`, but very large files can still be slow to open. Set an `openRowLimit` or switch to `schema` mode and load only the columns you need:
>
> ```json
> {
>   "f4dataprqt.fileViewer.openRowLimit": 100000
> }
> ```

> **Column statistics are on demand:** Nothing is summarized when a file opens. The stats icon on a column header reads **Generate stats for …** and computes that column only; once computed it reads **View stats for …**. Unique count and null % for every column (`SUMMARIZE`) run only when you click **Generate stats for all columns**, in the columns panel or in the schema overview. On large files that full summary is CPU-bound: expect roughly 15 seconds for 7 million rows × 100 columns.

#### `f4dataprqt.fileViewer.openRowLimit`

Optional row cap when `openMode` is `"data"` (default: `0` = unlimited).

Set to a positive number (e.g. `100000`) to apply a `LIMIT` to the auto-open query. Useful for sampling huge files without materializing the full result.

#### `f4dataprqt.fileViewer.enableEditing`

Allow editing cells and saving them back to the source file (default: `false`, read-only).

When enabled, double-click a cell to edit it. Supported formats: parquet, CSV, TSV, JSON, JSONL and NDJSON (Excel files stay read-only). Editing is only available when the whole file is loaded — no column selection and no `openRowLimit`.

> **Each save rewrites the whole file** (through a temp file and an atomic rename, so the original is never half-written). On multi-million-row files every edit can take several seconds, and the rewritten file uses DuckDB's default write options.

The setting takes effect the next time a file is loaded.

### Results Display

#### `f4dataprqt.resultsLocation`

Where to open query results (default: `"active"`).

| Value    | Description                                      |
| -------- | ------------------------------------------------ |
| `beside` | Open in a new editor group beside the SQL file   |
| `active` | Open in the same editor group as the SQL file    |

**Tip:** To open results below your SQL file instead of beside it, set VS Code's `workbench.editor.openSideBySideDirection` to `"down"`.

#### `f4dataprqt.pageSize`

Chunk size for virtualized scroll in the results table (default: `500`, range: 10–10,000). Rows load on demand as you scroll; this controls how many are fetched per network round-trip to the extension host.

#### `f4dataprqt.maxCopyRows`

Maximum rows for copy/export operations (default: `50000`, range: 1,000–1,000,000).

### Memory & Performance

The extension runs DuckDB inside VS Code's extension host process, which has a limited memory budget (~1.5 GB). To avoid crashing the extension when querying large files, DuckDB is configured to spill to disk when memory is exhausted.

#### `f4dataprqt.memoryLimit`

Maximum memory DuckDB can use before spilling to disk (default: `"1.5GB"`).

> **Warning:** The VS Code extension host has a hard heap limit of approximately 1.5 GB. Setting this significantly higher (e.g. `"3GB"`) **will crash the entire extension** with no error message — VS Code simply kills the process. If you experience silent crashes, check this setting first.

#### `f4dataprqt.maxTempDirectorySize`

Maximum disk space for DuckDB temp/spill files (default: `"15GB"`).

When DuckDB exceeds `memoryLimit`, it spills data to temporary files on disk. If those spill files exceed this limit, you'll see an error like:

```
DuckDB IO Error: failed to offload data block of size 256.0 KiB (5.8 GiB/5.8 GiB used).
This limit was set by the 'max_temp_directory_size' setting.
```

Increase this if you work with very large datasets:

```json
{ "f4dataprqt.maxTempDirectorySize": "50GB" }
```

#### `f4dataprqt.tempDirectory`

Directory for DuckDB temp/spill files (default: OS temp directory, a `duckdb-vscode` folder inside it, e.g. `%TEMP%\duckdb-vscode` on Windows).

Leave empty to use the OS temp directory, which is automatically cleaned up on reboot. Override this if the default location doesn't have enough disk space or isn't writable:

```json
{ "f4dataprqt.tempDirectory": "/path/to/large/disk/duckdb-temp" }
```

### Database Explorer

#### `f4dataprqt.explorer.defaultRowLimit`

Default row limit for Select Top Rows and Select Distinct Values in the database explorer (default: `1000`, range: 1–100,000).

#### `f4dataprqt.explorer.ignoredSchemas`

Schema names to hide from the database explorer tree (default: `[]`). Schemas can also be hidden via right-click → "Hide Schema" in the explorer.

### Autocomplete

#### `f4dataprqt.autocomplete.enabled`

Enable SQL autocomplete suggestions (default: `true`).

### SQL Formatting

#### `f4dataprqt.format.keywordCase`

Keyword casing style (default: `"upper"`).

| Value      | Description                                  |
| ---------- | -------------------------------------------- |
| `upper`    | Uppercase keywords (SELECT, FROM, WHERE)     |
| `lower`    | Lowercase keywords (select, from, where)     |
| `preserve` | Preserve original keyword casing             |

#### `f4dataprqt.format.indentStyle`

Indentation style (default: `"standard"`).

| Value          | Description                          |
| -------------- | ------------------------------------ |
| `standard`     | Standard indentation                 |
| `tabularLeft`  | Tabular style, keywords left-aligned |
| `tabularRight` | Tabular style, keywords right-aligned|

#### `f4dataprqt.format.logicalOperatorNewline`

Where to place logical operators relative to newlines (default: `"before"`).

| Value   | Description                        |
| ------- | ---------------------------------- |
| `before`| Place AND/OR before the newline    |
| `after` | Place AND/OR after the newline     |

### Query History

#### `f4dataprqt.history.persist`

Save query history to `.vscode/f4dataprqt-history.db` (default: `false`).

#### `f4dataprqt.history.maxEntries`

Maximum history entries to keep (default: `1000`).

### Offline / Restricted Networks

The bundled DuckDB downloads some extensions from `extensions.duckdb.org` the first time they are needed:

- `autocomplete` — on every startup (required for SQL completions)
- `excel` — the first time you open an `.xlsx` file

If that host is blocked (firewall, proxy, no internet), DuckDB initialization fails with an error such as `Failed to download extension autocomplete`. Install the extensions manually by placing the decompressed `.duckdb_extension` files in:

```
%USERPROFILE%\.duckdb\extensions\v1.5.6\windows_amd64\
```

For example, in PowerShell (replace `autocomplete` with `excel` for the Excel extension):

```powershell
$name = "autocomplete"
$dir  = "$env:USERPROFILE\.duckdb\extensions\v1.5.6\windows_amd64"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$gz   = "$dir\$name.duckdb_extension.gz"
Invoke-WebRequest -Uri "https://extensions.duckdb.org/v1.5.6/windows_amd64/$name.duckdb_extension.gz" -OutFile $gz
$in   = [IO.File]::OpenRead($gz)
$out  = [IO.File]::Create("$dir\$name.duckdb_extension")
$gzs  = New-Object IO.Compression.GZipStream($in, [IO.Compression.CompressionMode]::Decompress)
$gzs.CopyTo($out); $gzs.Close(); $out.Close(); $in.Close()
Remove-Item $gz
```

Then restart VS Code. The path contains the DuckDB version (`v1.5.6`): repeat this step when a new release bundles a different DuckDB version.

---

## Commands

| Command                    | Keybinding                          | Description                            |
| -------------------------- | ----------------------------------- | -------------------------------------- |
| f4data parquet: Execute Query      | `Cmd+Enter` / `Ctrl+Enter`          | Run all SQL in active editor           |
| f4data parquet: Run Statement      | —                                   | Run a single statement (via CodeLens)  |
| f4data parquet: Run at Cursor      | `Cmd+Shift+Enter` / `Ctrl+Shift+Enter` | Run the statement under the cursor |
| f4data parquet: Select Database    | —                                   | Switch active database                 |
| f4data parquet: Manage Extensions  | —                                   | Install/remove extensions              |
| f4data parquet: Query File         | —                                   | Query a data file (right-click)        |
| f4data parquet: Summarize File     | —                                   | Profile a data file                    |
| f4data parquet: Copy Query         | —                                   | Copy SELECT statement for file         |
| Go to Source File          | —                                   | Navigate from results to source SQL    |

---

## Requirements

- VS Code 1.85.0 or later
- macOS or Windows
- Bundled DuckDB 1.5.6
- Internet access on first launch (or a manual extension install, see [Offline / Restricted Networks](#offline--restricted-networks))

---

## License

MIT

---

_Not affiliated with DuckDB Labs. DuckDB is a trademark of DuckDB Labs._
