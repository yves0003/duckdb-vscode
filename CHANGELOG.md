# Change Log

All notable changes to the **f4data parquet** extension (`yves0003.f4dataparq`) are documented in this file.

This extension is a fork of [ChuckJonas/duckdb-vscode](https://github.com/ChuckJonas/duckdb-vscode). Versions up to 0.0.34 come from that project: their settings and commands use the `duckdb.` prefix, which is `f4dataprqt.` in this extension (for example `duckdb.pageSize` is now `f4dataprqt.pageSize`). Their issue links point to the original repository.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [0.1.2] - 2026-12-07

### Added
- **Go to column.** Press Ctrl+F (⌘F on macOS) in a grid, or click **go to column** at the right end of the stats bar, to search the columns by name (fuzzy, like the columns panel). Enter scrolls the grid so the column is centered, and once it is in view its header and cells light up for a moment, even for a column far away. A hidden column is listed dimmed; choosing it shows it again. Nothing is queried: the grid only scrolls. With several results on the page, the shortcut opens the search of the grid that has the focus.

- **Hide or show all columns at once.** The eye in the heading of the columns panel is now a button. It hides every column from the grid except the first one listed, since the grid always keeps one, and clicking it again shows them all. While you search the panel, it applies only to the listed columns, so you can type `montant` and hide or show every matching column in one click.

### Changed
- **The stats bar wraps in narrow panels.** Rows, columns, sort and the other stats go onto a second line instead of being cut off when the panel is narrow.
- **Columns panel headings show they can be sorted.** "Name", "Distinct" and "Null %" now carry the same sort icon as the grid's headers: a pale ⇅ until the list is sorted by that heading, then ↑ or ↓. Thin separators split the headings, and the distinct count column is a little wider so its French heading ("Distinctes") fits with the icon. Headings still line up with the values below, and no longer shift when the list is sorted or searched: the room of the drag grip is kept even when columns cannot be moved.

### Fixed
- **The SQL preview stayed open after "Open in Editor".** The query opened in an editor tab, but the preview window stayed open over the data and had to be closed by hand when coming back. It now closes when the query is opened in the editor, in the results grid and in the schema overview.

## [0.1.1] - 2026-12-06

### Added
- **Cross with in the schema overview.** A column's details in the schema overview (Parquet, CSV and Excel files, and database tables) now have the same **Cross with** list as the columns panel, above the distinct values. It counts on the whole file or table, without loading it, and follows the `f4dataprqt.fileViewer.crossNumericColumns` setting. A code × label cross on 5 million rows takes about 20 ms on Parquet and 150 ms on CSV. The choice is kept while you fold and unfold columns, and resets when you leave the overview.

### Changed
- **Stats in the display language.** Column stats now follow VS Code's display language and the `f4dataprqt.fileViewer.statsDecimals` setting throughout. Histogram bins read `1 234,5 – 2 000` in French, with the same decimals as the other stats, instead of the raw bounds sent by DuckDB. The axis reads `1,2 k`. Percentages share one format: `57 %` in the distinct values and `1,5 %` for nulls in French, `57%` and `1.5%` in English. A share that would round to zero shows as `<1 %`. Counts use the language's thousands separators. Opening a file is unaffected, because stats are computed only when asked.

### Fixed
- **Footer cut off in the data viewer.** When a data file showed its rows under the **Back to Overview** bar, the results still took the full window height, so the bar pushed the footer (Copy table, Export, Open in new tab) half out of view. The results now fit below the bar.
- **Tooltips cut at the edge of the panel.** A tooltip near the edge of the panel, such as "Export to file" at the bottom left, was cut off by the window. Tooltips now move to stay fully visible.

## [0.1.0] - 2026-12-06

### Added
- **Cross with another column.** In the columns panel, a **Cross with** list above a column's top values picks another column. The top values then group the rows by value and show, for each, how many values of the other column it has, in parentheses (`DTI (3)`); a click lists them with their counts and share within the value. A value with a single partner shows it directly (`LTV — Loan To Value`). A ✕ next to "Distinct values" stops crossing. Numeric columns are left out by default (not crossed, not offered to cross with); the `f4dataprqt.fileViewer.crossNumericColumns` setting turns them on, for codes stored as numbers: they then get distinct values once crossed. Likely partners (`code_x` / `lib_x`, `productCode` / `productLabel`, `CD_X` / `LB_X`) are suggested first, and active filters apply. One query: about 40 ms for a code × label cross on 5 million rows.
- **Hide columns.** The eye icon of a column in the columns panel hides it from the grid; the column stays listed (dimmed) and the eye shows it again. "Show all" in the panel header brings every column back, and the `cols` counter of the stats bar reads `47 / 50` while columns are hidden. Moving columns keeps the place of hidden ones. Copying cells or the table leaves hidden columns out; exporting to a file keeps every column. The choice resets when the file is reopened.
- **Thousands separators per column.** In the columns panel, a numeric column's details have a "Thousands separators in the grid" box: untick it for codes or identifiers stored as numbers (`75001` instead of `75 001`), without switching the whole grid to `raw`.
- **Thousands separators in the grid.** Numbers from 10,000 on are shown with thousands separators in VS Code's display language (`1 234 567,89` in French), so large values are easier to read; years and other 4-digit numbers stay as they are. The new `f4dataprqt.fileViewer.numberFormat` setting (`grouped` by default, or `raw`) turns it off. Copied cells keep the raw value. Integers too large for JavaScript numbers are now shown as numbers too (right-aligned, with separators).

### Changed
- **Distinct values in a scrolling box.** A column's values (up to 500, most frequent first) are listed under **Distinct values** (formerly "Top values") in a box showing five at a time, with the top of a sixth when there are more, that scrolls for the others, instead of the first ten plus an expandable "Other" row. Values beyond the 500 are still summed up below the box.
- **Only the column name selects the column.** Clicking the name in a header selects the whole column, as before, but the empty part of the header no longer does: it is now the area to drag the column from (grab cursor). Hovering the name changes its color instead of underlining it, and a tooltip explains the click.
- **Roomier column headers.** Headers have 2px more space above and below the name (6px with the default cell padding). Left and right spacing still matches the cells, so names stay aligned with their values.
- **"Generate stats for all columns" stands out.** The button, in the columns panel and the schema overview, uses VS Code's primary button colors and the interface font (bold) instead of the grid's monospace font.

### Fixed
- **Text columns that look like numbers had no distinct values.** The stats guessed a column's kind from its first value, so a text column of postal codes (`75001`, `2A004`) was treated as numeric: its stats failed and showed neither a distribution nor values. The column's type now decides (numbers → distribution, dates and timestamps → time series, everything else → distinct values), in the grid, the schema overview and the database tables alike. Text holding dates or 0/1 is shown as text.
- **Last English texts translated.** The filter's "No matching values" / "No values found" and the descriptions of the DuckDB extensions offered in the extension picker are now translated (French, Portuguese).
- **Tooltips you could not see.** The close crosses of the columns panel and of the column filter showed a "Close" tooltip above the button, outside the visible area: they no longer have one (the label stays for screen readers). The tooltips of the buttons at the top of the value and SQL windows (copy, close…) now show below the buttons, where they are visible.
- **Styles that silently did nothing.** Five CSS variables were used but never defined, so their rules were ignored. Now defined: a hover background for the copy buttons, the `cols` counter and similar small buttons, a light tint behind a column's expanded stats and its type icon, small (10px) text for the Unique / Null % values and the stats labels, the Columns panel title size, rounded corners on clickable stats, and the blue color of the Columns panel resize handle while dragging.

### Internal
- The grid's selection and copy logic and its number formatting moved to plain modules (`src/webview/utils/selection.ts`, `numberFormat.ts`) with unit tests, including copies after columns were moved.

## [0.0.38] - 2026-12-06

### Added
- **Move columns by dragging.** Drag a column header to move the column; a blue bar shows where it will land. In the columns panel, drag a row (a grip shows on hover) while the list is not sorted or searched. Only the display changes, so nothing is recomputed. Copying cells or the whole table follows the new order; exporting to a file keeps the file's order. While the order differs, "order: modified" appears in the stats bar and "Reset order" in the columns panel; click either to restore the original order. The order resets when the file is reopened.

### Fixed
- **Dates are shown as dates.** A `DATE` showed as `2024-01-15T00:00:00.000Z`; it now shows as `2024-01-15`. Timestamps show as `2024-01-15 14:30:05.123456`, keeping microseconds and without the false `Z` (UTC) marker; times and intervals show as text (`14:30:05`, `3 days`) instead of raw numbers or objects. Copying cells gives the same text. Date, time and timestamp columns are shown in green. Columns containing `infinity` dates no longer fail to display.

## [0.0.37] - 2026-12-05

### Added
- **Decimal places in column stats.** The new `f4dataprqt.fileViewer.statsDecimals` setting (default `2`) sets how many digits are shown after the decimal point for min, max, percentiles, mean, standard deviation and sum. Stats numbers now also use the separators of VS Code's display language (for example `1 234,56` in French).

### Changed
- **Sum in numeric column stats.** The stats of a numeric column now include the sum of its values (null values ignored), next to the mean and standard deviation. It respects the active filters.
- **One value per line in column stats.** Total, non-null, null, unique, min and max are listed one per line instead of two per line, like the numeric stats table.
- **Row numbers stay visible when scrolling sideways.** The row-number column is frozen on the left edge of the grid, like in a spreadsheet, with a light shadow marking the edge.

### Fixed
- **Top values use the panel's width.** Values were always cut after 15 characters; they now show in full and are only shortened with "…" when the panel is too narrow (hover for the full value).
- **Clearer about which stats are estimates.** Only the percentiles (marked ≈) and the distinct counts in the column list and schema overview (marked ~) are approximate. The "~" is removed from the exact distinct count in a column's detailed stats, and the stats table is titled "Statistics" instead of "Approx. Statistics". The "Unique" header of the schema overview is translated.
- **Integer columns starting with 0 or 1 were treated as yes/no columns in the stats**, so they showed top values instead of the mean, quantiles, histogram and sum. The stats now use the column's real type when it is numeric.

## [0.0.36] - 2026-12-03

### Added
- **Grid font size setting.** `f4dataprqt.fileViewer.fontSize` sets the font size of the data grid (cells, column headers and row numbers) in the data viewer and query results. It defaults to `10` px for a small, dense grid; set it to `0` to use the editor font size. Column headers are always one pixel larger than the cells. Open grids update as soon as the setting changes.

### Changed
- **See more than the top 10 values.** In a text column's stats, the **Other** row now shows how many values it groups and can be clicked to open a fixed-height, scrollable list of the next values (up to 500 values in total). Anything beyond that is summarized on the last line. The stats query is also faster than before on columns with many distinct values.
- **Faster access to a column's stats.** The **cols** button opens the columns panel with the search focused: type part of a column name and press **Enter** to show its stats (**Escape** clears the search, then closes the panel). The column whose stats are open is scrolled to the top of the list, including when you click a header's stats icon. Clicking anywhere outside the panel closes it, except a column header's stats icon, which switches the panel to that column.
- **Compact grid.** Less space around values and column names (2 px × 6 px in cells instead of 8 px × 12 px), so more rows and columns fit on screen. Adjust it with the new `f4dataprqt.fileViewer.cellPaddingVertical` and `f4dataprqt.fileViewer.cellPaddingHorizontal` settings; open grids update immediately.
- **Column widths no longer shift while browsing.** Widths are measured once from the first rows displayed and kept while scrolling, sorting and filtering. Drag a column edge to change one.
- **Rows load 500 at a time.** `f4dataprqt.pageSize` now defaults to `500` instead of `100`, so a new view shows 500 rows from the first fetch and scrolling needs fewer round-trips.
- Local `.csv` and `.parquet` files are no longer included in the packaged extension.

### Fixed
- Translated the remaining English texts in the data viewer (columns panel title, schema overview, sheet and statement counts, copy messages, empty results, cell window). The **Generate stats for all columns** button is centered in the columns panel.

## [0.0.35] - 2026-12-02

### Added
- **French and Portuguese (Brazil) translations.** Commands, settings, menus, notifications, the explorer views and the data viewer follow VS Code's display language (`Configure Display Language`). English is used for every other language. Messages coming from DuckDB itself stay in English.

### Changed
- **CSV and Excel files no longer open in the data viewer by default.** `f4dataprqt.fileViewer.csv` and `f4dataprqt.fileViewer.excel` now default to `false`, so `.csv`, `.tsv` and `.xlsx` files open in VS Code's usual editor. Turn the settings on to open them in the data viewer automatically, or use **right-click → Open With…** for a single file. Parquet files still open in the data viewer by default.
- **Large Parquet files open instantly.** Parquet files are no longer copied into a temp table when opened: pages are read straight from the file, and sorting or filtering builds a small row-number index instead of a full copy (7 million rows open in under 0.1 s instead of ~7 s). Other formats, and Parquet files with `enableEditing` on, still use the temp table copy.
- **Data files open straight into the rows.** `f4dataprqt.fileViewer.openMode` now defaults to `data` instead of `schema`. Set it back to `schema` to land on the column overview first.
- **Column statistics are computed on demand.** The column header stats icon (now **Generate stats for …**, then **View stats for …**) computes only that column instead of summarizing every column. The columns panel and the schema overview no longer run `SUMMARIZE` automatically: click **Generate stats for all columns** to get unique counts and null % for every column.
- **Cell editing in the data viewer is now opt-in.** Set `f4dataprqt.fileViewer.enableEditing` to `true` to edit cells and save them back to the source file. By default the viewer is read-only; double-click still shows the full cell value.

## [0.0.34] - 2026-05-31

### Changed
- **SQL preview modals are read-only again; editing happens in a real editor.** The in-panel SQL editor introduced in 0.0.26 is removed — the "View SQL" / "SQL Preview" modal is now a syntax-highlighted, read-only preview. Use **Open in Editor** (or **Go to Source File**) to edit the query in a first-class SQL editor with highlighting, completion, and error reporting. The separate filtered/sorted "View Query" modal is folded into the single SQL modal behind an **Apply filters & sort** toggle (shown only when a filter or sort is active), and the standalone "SQL" badge in the stats bar is removed.
- **Running a query opened from the data viewer reuses its panel.** When you "Open in Editor" from a file or table overview and run the resulting SQL, the results now replace the originating viewer panel instead of spawning a separate results tab.
- Bumped `@duckdb/node-api` from `1.5.2-r.1` to `1.5.3-r.2` (DuckDB engine v1.5.3).

### Fixed
- **Infinite scroll could not reach rows past ~883k** in large results ([#10](https://github.com/ChuckJonas/duckdb-vscode/issues/10)). The virtualized scroll surface exceeded the browser's maximum element height (2^24 px), clamping everything beyond it out of reach. The surface is now capped below that ceiling and scaled, so every row in multi-million-row results is reachable. Below ~420k rows scrolling is unchanged (1:1); above it the scrollbar maps proportionally onto the full result set. Also disabled browser scroll anchoring on the results viewport to prevent a scroll feedback loop.
- **Editing the query inline in the results panel did not update the view** and reset the horizontal scroll position ([#12](https://github.com/ChuckJonas/duckdb-vscode/issues/12)). Inline query editing is removed in favor of editing in a real SQL editor, which eliminates both the stale-view and scroll-reset behavior.

## [0.0.26] - 2026-05-20

### Added
- **Editable SQL modal** — every "View SQL" / "SQL Preview" modal is now a SQL editor: tweak the query and press ⌘↵ / Ctrl+↵ to run it in place. Works for the file overview preview, the original-query modal in the results table, and the filtered/sorted full-query modal. "Open in Editor" now uses the edited text. Tab inserts spaces.
- New `duckdb.fileViewer.openMode` setting (`data` | `schema`, default `schema`) and `duckdb.fileViewer.openRowLimit` (default `0` = unlimited). Set `openMode` to `"data"` to jump straight into rows on file open — useful for smaller files or when you prefer immediate data access.
- Skeleton-cell shimmer for rows whose chunk hasn't arrived yet — visible while you scroll faster than chunks fetch.

### Changed
- **Virtualized infinite scroll for results.** Auto-open no longer applies a `LIMIT` by default; the full result set is materialized into a DuckDB temp table and rows are streamed into the viewport on demand in 100-row chunks. Only the rows currently in (or near) the viewport live in the DOM, so scrolling 10M rows does not OOM the webview. A bounded LRU chunk cache (~80 chunks ≈ 8k rows) keeps memory flat as you scroll. Pagination buttons are gone — the scrollbar maps directly to the full result set.
- `duckdb.pageSize` now defaults to `100` (the chunk size for infinite scroll) instead of `1000`.
- The data viewer's refresh button now re-runs the most recent query (default top-N, ad-hoc edit, or column selection) instead of dropping back to the schema view.
- The `requestPage` IPC echoes a `requestVersion` so chunk responses from prior sort/filter contexts are dropped instead of corrupting the cache.
- DuckDB now spills to a per-process subdirectory under `<os.tmpdir>/duckdb-vscode/pid-<pid>-<random>/` (created via `mkdtempSync`); the directory is removed on extension shutdown so spill files don't accumulate across sessions. User-configured `duckdb.tempDirectory` is respected and never deleted.
- Bumped `@duckdb/node-api` from `1.4.3-r.3` to `1.5.2-r.1`.

### Fixed
- When an auto-loaded query errors out, a "Back to Schema" recovery button appears so the session is not stuck on the error screen.

### Notes
- `Cmd+A` followed by Copy on a huge result set is intentionally capped at 10,000 rows (with a trailing `-- truncated` marker). For full exports, use the **Copy Table** / **Export** buttons in the footer — those use the server-side copy path and respect `duckdb.maxCopyRows`.

### Added (continued)
- **Resizable row-number gutter.** Default width now scales with the digit count of the current result set (so `10,000,000` doesn't clip), and a drag handle on the `#` header lets you resize it like any other column. Row indexes are formatted with thousands separators.
- **Editable cells with save-to-file.** Double-click a cell in the data viewer to open the expansion modal in **edit** mode — type the new value and press ⌘↵ (or click Save) to persist. Save UPDATEs the in-memory DuckDB cache and rewrites the source file via `COPY ... TO 'tmp'` followed by an atomic rename, so a crash mid-write can never corrupt the original. Empty input means NULL; `TRY_CAST` makes type-incompatible input fall back to NULL instead of erroring. Supported formats: `parquet`, `csv`, `tsv`, `json`, `jsonl`, `ndjson`. Editing is gated to safe contexts only — disabled when the cache is a derived projection, a `LIMIT`-sampled load, an ad-hoc SQL result, or an `xlsx` sheet (no DuckDB write support). Complex types (`LIST`, `STRUCT`, `MAP`) are read-only for now.

## [0.0.25] - 2026-05-20

### Fixed
- Opening a CSV (or any data file) no longer blocks for ~75s when a configured remote database (e.g. Postgres) is unreachable. Auto-attach now runs in parallel on isolated connections with a configurable timeout, so a stuck `ATTACH` cannot block extension activation, the main connection, or unrelated file previews.
- Queries with a trailing `-- comment` on the last line no longer fail with a parser error. The internal `CREATE TEMP TABLE ... AS (...)` wrapper now puts the closing `)` on its own line so it isn't consumed by the line comment ([#6](https://github.com/ChuckJonas/duckdb-vscode/issues/6)).
- The results panel's Refresh button now re-runs the most recently executed SQL instead of reverting to the SQL from the first run. The cached `queries` array was not being refreshed when a panel was reused for a new run.

### Added
- New `duckdb.autoAttachTimeoutMs` setting (default `10000`, min `1000`) — how long auto-attach waits for each database on startup before marking it as detached and surfacing a Retry notification.

## [0.0.24] - 2026-03-25

### Added
- **Excel file support** — `.xlsx` files now open directly in the DuckDB data viewer. Workbooks with multiple sheets show a container overview with expandable column previews per sheet; click "Open" to explore any sheet with full column stats, pagination, sorting, filtering, and export.
- New `duckdb.fileViewer.excel` setting (default: on) to control auto-opening `.xlsx` files
- The DuckDB `excel` extension is auto-installed and loaded on first `.xlsx` open
- `read_xlsx` added to SQL autocomplete suggestions
- Added `"Data Science"` marketplace category and `excel`, `xlsx`, `spreadsheet`, `sql` keywords for discoverability

### Internal
- Zero-dependency xlsx sheet name reader (`xlsxSheetReader.ts`) — parses ZIP central directory + `xl/workbook.xml` using only Node builtins (`fs` + `zlib`)
- New `ContainerOverview` React component and `setupMultiTableOverviewWebview` handler for multi-table file types
- `MultiTableDataSource` interface in `overviewHandler.ts` for future `.db`/`.duckdb` file support

## [0.0.23] - 2026-03-01

### Added
- Parquet key-value metadata viewer (click metadata count in file overview header)

### Fixed
- File/table explorer no longer loses state when panel is unfocused
- Minor style fix with fuzzy search highlighting

## [0.0.22] - 2026-02-17

### Added
- **Schema Overview**: data files and database tables/views now open to a landing page showing table metadata, column summaries (type, distinct count, null %), and a sample-data preview
- **Table/View Explorer**: browse database tables and views via "Open Table" in the explorer — opens a virtual file with the same overview + results experience as data files
- **Columns Panel**: fuzzy search across columns, expandable column details with type icons, copy column name, and click-to-filter
- "View SQL" modal showing the generated query for any overview
- `FileOverview` and `ColumnsPanel` components shared across data files and database tables

### Changed
- `DataFileEditorProvider` and new `TableEditorProvider` share common overview logic via `overviewHandler`

## [0.0.21] - 2026-02-17

### Added
- **Resource management settings**: `duckdb.maxMemory` and `duckdb.tempDirectory` for controlling DuckDB memory and disk usage
- **Inline loading indicator**: shows a spinner decoration on the executing statement while a query is running

## [0.0.20] - 2026-02-17

### Changed
- DuckDB in-process memory now capped to fit within VS Code extension host limits (prevents out-of-memory crashes)
- Updated marketplace keywords

## [0.0.19] - 2026-02-16

### Added
- **Data File Viewer**: open `.parquet`, `.csv`, `.tsv`, `.json`, `.jsonl`, and `.ndjson` files directly in the DuckDB results view — no more "binary file" errors for Parquet, and CSV files render as a rich data table out of the box
- Parquet and CSV/TSV auto-open with DuckDB by default; JSON/JSONL available via **Open With… → DuckDB Data Viewer**
- New settings to control auto-open behavior:
  - `duckdb.fileViewer.parquet` (default: on)
  - `duckdb.fileViewer.csv` (default: on)
  - `duckdb.fileViewer.json` (default: off — plain `.json` is never auto-opened to avoid disrupting config files)
- Full results experience for data files: pagination, sorting, filtering, column stats, export, and refresh all work the same as regular query results

## [0.0.18] - 2026-02-15

### Fixed
- Column number formatting bug in filter popovers and histograms

### Changed
- Added proper type-checking (`tsc --noEmit`) to the build process
- Updated README with new demo GIFs (live preview, Parquet querying)

## [0.0.17] - 2026-02-14

### Fixed
- Peek view edge case bugs

## [0.0.16] - 2026-02-14

### Added
- **Peek Results**: new "Peek" CodeLens action on every SQL statement — runs the query and shows results inline in a VS Code peek view as a formatted ASCII table
- **Live Preview**: while a peek view is open, editing the SQL document automatically re-executes and refreshes the preview (debounced, configurable via `duckdb.peekResults.debounceMs`)
- **Run Statement at Cursor** command (`Cmd+Shift+Enter` / `Ctrl+Shift+Enter`) — executes the single statement under the cursor without selecting it
- **Result summary in CodeLens**: after execution, each statement shows its row count and timing inline (e.g. `✓ 42 rows (12.3ms)`) — click to peek
- **Extension auto-load management**: "Add to Auto-load" and "Remove from Auto-load" context menu actions in the Extensions panel; new `duckdb.extensions.autoLoad` setting replaces the old `duckdb.extensions` array (auto-migrated)
- **Load Extension** context menu action for installed-but-not-loaded extensions
- **HTTP safety guard**: live preview detects HTTP/S3/cloud URLs and pauses execution if `cache_httpfs` is not loaded, offering a one-click install
- `cache_httpfs` added to the common extensions quick-pick list

### Changed
- **Theme-aware result panel**: all hardcoded colors replaced with VS Code CSS variables (`--vscode-*`), so the results webview adapts to any theme (light, dark, high contrast)
- Font family and size now inherit from the editor via `--vscode-editor-font-family` and `--vscode-editor-font-size`
- Extension installation now tries the core repository first, then automatically falls back to the community repository (no manual flag needed)
- "Add Extension…" renamed to "Install Extension…" in the Extensions panel
- Extensions explorer now shows auto-load status in the description and richer Markdown tooltips
- Autocomplete skips `DESCRIBE` for remote HTTP/S3 sources when `cache_httpfs` is not loaded, avoiding unwanted network requests during typing

### Internal
- New `ResultDocumentProvider` — virtual document provider for the `duckdb-results://` URI scheme used by peek views
- New `resultCacheService` — in-memory LRU cache (50 entries) storing recent query results keyed by document URI + statement offset
- `parseSqlStatements` and `getCachedResultsForDoc` exported from their respective modules for reuse
- `databaseManager` exposes `engineType` on `CombinedDatabaseInfo` for future use

## [0.0.15] - 2026-02-14

### Added
- Find Table/View search in database explorer (quick pick across all databases and schemas)
- Search History command with quick pick (Run Again, Open in Editor, Copy SQL actions)
- Expandable column stats in explorer tree (Type, Min, Max, Unique, Nulls via SUMMARIZE)
- "Copy as INSERT" and "Copy as CREATE TABLE" context menu actions on tables/views
- "Hide Schema" context menu action with `duckdb.explorer.ignoredSchemas` setting
- "Show Hidden Schemas..." command to restore hidden schemas
- Auto-refresh explorer after DDL/DML statements (CREATE, DROP, ALTER, etc.)

### Changed
- "Select Column" replaced with "Select Distinct Values" (GROUP BY + COUNT, sorted by frequency)
- "Select Top 100" renamed to "Select Top Rows" with configurable limit via `duckdb.explorer.defaultRowLimit` (default: 1000)
- Single-schema databases now skip the schema level in the explorer tree (fewer clicks)

## [0.0.14] - 2026-02-13

### Improved
- Enhanced auto-complete functionality
- CSS and component cleanup

### Fixed
- Code lens not loading in some cases

## [0.0.13] - 2026-02-12

(skipped - packaging issue)

## [0.0.12] - 2026-02-12

### Added
- Inline decorations showing success/failure status for executed statements

## [0.0.11] - 2026-02-12

### Added
- Refresh button in the query results panel
- SQL formatting support

## [0.0.10] - 2026-02-12

### Added
- Badges and performance notes in README

### Fixed
- Detach on current database now works correctly
- Debug build issues resolved

### Changed
- Code cleanup and refactors

## [0.0.9] - 2026-02-01

### Improved
- Better FROM clause autocomplete suggestions

## [0.0.8] - 2026-02-01

(skipped - version bump only)

## [0.0.7] - 2026-02-01

### Changed
- Replaced autocomplete extension with custom implementation

### Fixed
- Build platform target issue

## [0.0.6] - 2026-02-01

### Fixed
- Filters now persist correctly on refresh
- Comment parsing no longer breaks query execution

## [0.0.5] - 2026-01-30

### Added
- Published extension to Open VSX Registry

## [0.0.4] - 2026-01-30

### Added
- Demo GIFs in README showing CSV querying and database explorer

### Fixed
- Multi-statement execution now correctly reuses same results panel per file
- Column statistics display correctly when switching between statements
- Excluded large GIFs from extension bundle (reduces size from 65MB to 33MB)

## [0.0.3] - 2026-01-30

(skipped - packaging issue)

## [0.0.2] - 2026-01-29

### Added
- Custom DuckDB icon for results panel tab
- Third-party license attribution

### Changed
- Status bar moved to right side with database icon
- Removed duck emoji from panel titles
- Improved marketplace icon

### Fixed
- Results panel no longer moves when re-running queries
- Individual statements now reuse the same results panel per file
- Column stats now correctly display when switching between statements

## [0.0.1] - 2026-01-29

- Initial release
