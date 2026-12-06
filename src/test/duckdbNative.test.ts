/**
 * Native binding tests for DuckDBService
 *
 * Exercises the real @duckdb/node-api native binding (no VS Code host), so a
 * missing or wrong-platform binding fails here on every CI OS, including
 * Windows. Paths are built with `path` so Windows runs use backslashes.
 *
 * Run with: npx tsx --test src/test/duckdbNative.test.ts
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { DuckDBService, buildQueryFileSql } from "../services/duckdb";

const FIXTURES = path.join(__dirname, "fixtures");

// Apostrophe + space exercise SQL string escaping of local paths
function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `${prefix} it's-`));
}

function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  } catch (e) {
    console.warn(`cleanup failed for ${dir}:`, e);
  }
}

describe("DuckDB native binding", () => {
  let service: DuckDBService;

  before(async () => {
    service = new DuckDBService();
    await service.initialize();
  });

  after(async () => {
    await service.close();
  });

  it("loads the binding for this platform and runs a query", async () => {
    const rows = await service.query("SELECT 42 AS answer, version() AS v");
    assert.strictEqual(Number(rows[0].answer), 42);
    assert.match(String(rows[0].v), /^v\d+\.\d+/);
  });

  it("executes multiple statements and caches SELECT results", async () => {
    const result = await service.executeQuery(
      "CREATE TABLE t AS SELECT * FROM range(250) r(i); SELECT i FROM t ORDER BY i;",
      100
    );
    assert.strictEqual(result.statements.length, 2);
    const select = result.statements[1];
    assert.strictEqual(select.meta.totalRows, 250);
    assert.strictEqual(select.page.rows.length, 100);
    assert.deepStrictEqual(select.meta.columns, ["i"]);
  });

  it("returns dates and times as DuckDB formats them", async () => {
    const result = await service.executeQuery(
      `SELECT DATE '2024-01-15' AS d, 'infinity'::DATE AS inf,
        '-infinity'::TIMESTAMP AS ninf,
        TIMESTAMP '2024-01-15 14:30:05.123456' AS ts, TIME '14:30:05' AS t,
        INTERVAL 3 DAY AS i, [DATE '2024-01-15'] AS l`,
      100
    );
    const { __rowid, ...row } = result.statements[0].page.rows[0];
    assert.deepStrictEqual(row, {
      d: "2024-01-15",
      inf: "infinity",
      ninf: "-infinity",
      ts: "2024-01-15 14:30:05.123456",
      t: "14:30:05",
      i: "3 days",
      l: ["2024-01-15"],
    });
  });

  it("reads a local CSV file by OS-native path", async () => {
    const sql = buildQueryFileSql(path.join(FIXTURES, "users.csv"));
    const rows = await service.query(sql);
    assert.ok(rows.length > 0);
    assert.strictEqual(rows[0].name, "Alice");
  });

  it("attaches a database file whose path contains a quote", async () => {
    const dir = makeTempDir("duckdb-attach");
    const dbPath = path.join(dir, "test.duckdb");
    try {
      await service.run(
        `ATTACH '${dbPath.replace(/'/g, "''")}' AS "native_test"`
      );
      await service.run(
        `CREATE TABLE native_test.items AS SELECT 'x' AS k, 1 AS v`
      );
      const rows = await service.query("SELECT * FROM native_test.items");
      assert.deepStrictEqual(
        rows.map((r) => [r.k, Number(r.v)]),
        [["x", 1]]
      );
      await service.run(`DETACH "native_test"`);
      assert.ok(fs.existsSync(dbPath));
    } finally {
      removeDir(dir);
    }
  });
});

describe("DuckDBService lifecycle", () => {
  it("accepts a temp directory whose path contains a quote", async () => {
    const dir = makeTempDir("duckdb-spill");
    const service = new DuckDBService();
    try {
      await service.initialize({ tempDirectory: dir });
      const rows = await service.query(
        "SELECT current_setting('temp_directory') AS d"
      );
      assert.strictEqual(path.resolve(String(rows[0].d)), path.resolve(dir));
    } finally {
      await service.close();
      removeDir(dir);
    }
  });

  it("removes its own temp directory on close", async () => {
    const service = new DuckDBService();
    await service.initialize();
    const rows = await service.query(
      "SELECT current_setting('temp_directory') AS d"
    );
    const tempDir = String(rows[0].d);
    assert.ok(fs.existsSync(tempDir));
    await service.close();
    assert.ok(!fs.existsSync(tempDir));
  });
});

describe("Direct Parquet reads", () => {
  let service: DuckDBService;
  let dir: string;
  let file: string;

  // 2,000 rows in row groups of 300, so pages and the index span several
  // row groups. k repeats every 1,000 rows to exercise sort tie-breaking.
  before(async () => {
    dir = makeTempDir("duckdb-direct");
    file = path.join(dir, "rows.parquet");
    service = new DuckDBService();
    await service.initialize();
    await service.run(
      `COPY (SELECT range AS id, (range * 7919) % 1000 AS k,
        CASE WHEN range % 10 = 0 THEN NULL ELSE 'g' || (range % 5) END AS g
        FROM range(2000))
       TO '${file.replace(/'/g, "''")}' (FORMAT PARQUET, ROW_GROUP_SIZE 300)`
    );
  });

  after(async () => {
    await service.close();
    removeDir(dir);
  });

  const ids = (rows: Record<string, unknown>[]) => rows.map((r) => Number(r.id));

  async function expectedIds(sql: string): Promise<number[]> {
    return ids(await service.query(sql.replace("$F", `'${file.replace(/'/g, "''")}'`)));
  }

  it("opens without copying and pages in file order", async () => {
    const result = await service.openParquetDirect(file, "SELECT * FROM f", 100);
    const { meta, page } = result.statements[0];
    assert.strictEqual(meta.totalRows, 2000);
    assert.deepStrictEqual(meta.columns, ["id", "k", "g"]);
    assert.deepStrictEqual(ids(page.rows), [...Array(100).keys()]);
    assert.ok(!("__rowid" in page.rows[0]), "direct rows must not be editable");

    const deep = await service.fetchPage(meta.cacheId, 1900, 100);
    assert.deepStrictEqual(ids(deep.rows), [...Array(100).keys()].map((i) => 1900 + i));
    assert.strictEqual(deep.totalRows, 2000);
    await service.dropCache(meta.cacheId);
  });

  it("sorts through the row-number index with stable ties", async () => {
    const { meta } = (await service.openParquetDirect(file, "q", 100)).statements[0];
    const expected = await expectedIds(
      "SELECT id FROM $F ORDER BY k DESC NULLS LAST, id"
    );
    for (const offset of [0, 1000, 1950]) {
      const page = await service.fetchPage(meta.cacheId, offset, 100, "k", "desc");
      assert.deepStrictEqual(ids(page.rows), expected.slice(offset, offset + 100));
      assert.strictEqual(page.totalRows, 2000);
    }
    await service.dropCache(meta.cacheId);
  });

  it("applies filters, alone and with a sort", async () => {
    const { meta } = (await service.openParquetDirect(file, "q", 100)).statements[0];
    const where = `"g" = 'g3'`;
    const filtered = await service.fetchPage(meta.cacheId, 0, 1000, undefined, undefined, where);
    assert.deepStrictEqual(
      ids(filtered.rows),
      await expectedIds(`SELECT id FROM $F WHERE ${where} ORDER BY id`)
    );
    assert.strictEqual(filtered.totalRows, 400);

    const sorted = await service.fetchPage(meta.cacheId, 100, 100, "k", "asc", where);
    const expected = await expectedIds(
      `SELECT id FROM $F WHERE ${where} ORDER BY k ASC NULLS LAST, id`
    );
    assert.deepStrictEqual(ids(sorted.rows), expected.slice(100, 200));
    assert.strictEqual(sorted.totalRows, 400);
    await service.dropCache(meta.cacheId);
  });

  it("respects column selection and row cap", async () => {
    const { meta, page } = (
      await service.openParquetDirect(file, "q", 100, ["id", "k"], 500)
    ).statements[0];
    assert.deepStrictEqual(meta.columns, ["id", "k"]);
    assert.strictEqual(meta.totalRows, 500);
    assert.deepStrictEqual(Object.keys(page.rows[0]), ["id", "k"]);

    const sorted = await service.fetchPage(meta.cacheId, 0, 1000, "k", "desc");
    assert.strictEqual(sorted.totalRows, 500);
    assert.ok(ids(sorted.rows).every((id) => id < 500));
    await service.dropCache(meta.cacheId);
  });

  it("supports stats, distinct values and summaries on the view", async () => {
    const { meta } = (await service.openParquetDirect(file, "q", 100)).statements[0];
    const stats = await service.getCacheColumnStats(meta.cacheId, "g");
    assert.strictEqual(stats.total, 2000);
    assert.strictEqual(stats.nullCount, 200);
    // id = 0..1999, so the sum is 1999 × 2000 / 2. Its first value is 0,
    // which must not make the integer column pass for a boolean.
    const idStats = await service.getCacheColumnStats(meta.cacheId, "id");
    assert.strictEqual(idStats.type, "numeric");
    assert.strictEqual(idStats.sum, 1999000);
    const distinct = await service.getColumnDistinctValues(meta.cacheId, "g");
    assert.strictEqual(distinct.length, 5);
    const summaries = await service.getCacheColumnSummaries(meta.cacheId);
    assert.deepStrictEqual(summaries.map((s) => s.name), ["id", "k", "g"]);
    await service.dropCache(meta.cacheId);
  });

  it("returns up to 500 top values and a remainder row", async () => {
    // 700 distinct strings over 2,000 rows: v0..v599 appear 3 times,
    // v600..v699 twice.
    const many = path.join(dir, "many.parquet");
    await service.run(
      `COPY (SELECT 'v' || (range % 700) AS s FROM range(2000))
       TO '${many.replace(/'/g, "''")}' (FORMAT PARQUET)`
    );
    const { meta } = (await service.openParquetDirect(many, "q", 100)).statements[0];
    const stats = await service.getCacheColumnStats(meta.cacheId, "s");
    const top = (stats.topValues ?? []).filter((v) => v.type === "top_n");
    const other = (stats.topValues ?? []).find((v) => v.type === "other");
    assert.strictEqual(top.length, 500);
    assert.ok(top.every((v) => v.count === 3));
    // The remainder covers the other 200 values: 100 × 3 + 100 × 2 rows.
    assert.deepStrictEqual(
      other && { count: other.count, distinct: other.distinct },
      { count: 500, distinct: 200 }
    );
    await service.dropCache(meta.cacheId);
  });

  it("uses the column type, not the first value, to pick the stats", async () => {
    const typed = path.join(dir, "typed.parquet");
    // Text that looks like numbers, dates or booleans stays text.
    await service.run(
      `COPY (SELECT * FROM (VALUES
          ('75001', '2024-01-15', '1', TIMESTAMP_NS '2024-01-15 10:00:00.123456789', true),
          ('75001', '2024-02-01', '0', TIMESTAMP_NS '2024-01-16 10:00:00', false),
          ('2A004', 'n/a', '1', TIMESTAMP_NS '2024-01-17 10:00:00', true)
        ) v(postal_code, date_text, flag_text, ts_ns, flag))
       TO '${typed.replace(/'/g, "''")}' (FORMAT PARQUET)`
    );
    const { meta } = (await service.openParquetDirect(typed, "q", 100)).statements[0];
    const postal = await service.getCacheColumnStats(meta.cacheId, "postal_code");
    assert.strictEqual(postal.type, "string");
    assert.deepStrictEqual(
      postal.topValues?.map((v) => [v.value, v.count]),
      [["75001", 2], ["2A004", 1]]
    );
    assert.strictEqual((await service.getCacheColumnStats(meta.cacheId, "date_text")).type, "string");
    assert.strictEqual((await service.getCacheColumnStats(meta.cacheId, "flag_text")).type, "string");
    assert.strictEqual((await service.getCacheColumnStats(meta.cacheId, "ts_ns")).type, "date");
    const flag = await service.getCacheColumnStats(meta.cacheId, "flag");
    assert.strictEqual(flag.type, "string");
    assert.strictEqual(flag.topValues?.length, 2);
    await service.dropCache(meta.cacheId);
  });

  it("counts combinations of two columns, grouped by the first", async () => {
    const pairs = path.join(dir, "pairs.parquet");
    // LTV: two spellings of one label. DTI: two labels plus a missing one.
    // NULL code once.
    await service.run(
      `COPY (SELECT * FROM (VALUES
          ('LTV', 'Loan To Value'), ('LTV', 'Loan To Value'), ('LTV', ' loan to value '),
          ('DTI', 'Debt To Income'), ('DTI', 'Debt To Income'), ('DTI', 'Dette / revenu'),
          ('DTI', NULL), (NULL, 'Unknown')
        ) v(code, label))
       TO '${pairs.replace(/'/g, "''")}' (FORMAT PARQUET)`
    );
    const { meta } = (await service.openParquetDirect(pairs, "q", 100)).statements[0];

    const byCode = await service.getCacheCrossCounts(meta.cacheId, "code", "label");
    assert.strictEqual(byCode.rows, 8);
    assert.strictEqual(byCode.groupCount, 3);
    assert.deepStrictEqual(byCode.groups.map((g) => [g.value, g.count]), [
      ["DTI", 4], ["LTV", 3], [null, 1],
    ]);
    const [dti, ltv] = byCode.groups;
    assert.deepStrictEqual(dti.items, [
      { value: "Debt To Income", count: 2 },
      { value: "Dette / revenu", count: 1 },
      { value: null, count: 1 },
    ]);
    assert.strictEqual(dti.distinctItems, 3, "NULL counts as one value");
    // Values are kept as stored: case and spaces make another value.
    assert.strictEqual(ltv.distinctItems, 2);

    // Inverted: one label, which codes?
    const byLabel = await service.getCacheCrossCounts(meta.cacheId, "label", "code");
    assert.deepStrictEqual(byLabel.groups[0], {
      value: "Debt To Income", count: 2, distinctItems: 1,
      items: [{ value: "DTI", count: 2 }],
    });

    // Filters apply.
    const filtered = await service.getCacheCrossCounts(meta.cacheId, "code", "label", `"code" = 'LTV'`);
    assert.strictEqual(filtered.rows, 3);
    assert.strictEqual(filtered.groups.length, 1);
    await service.dropCache(meta.cacheId);
  });

  it("counts combinations straight from a file or a table (schema overview)", async () => {
    const values = `SELECT * FROM (VALUES
        ('LTV', 'Loan To Value'), ('LTV', 'Loan To Value'),
        ('DTI', 'Debt To Income'), ('DTI', 'Dette / revenu'), ('DTI', 'Debt To Income')
      ) v("my code", label)`;
    const expected = [
      ["DTI", 3, 2, [{ value: "Debt To Income", count: 2 }, { value: "Dette / revenu", count: 1 }]],
      ["LTV", 2, 1, [{ value: "Loan To Value", count: 2 }]],
    ];
    const summary = (c: Awaited<ReturnType<DuckDBService["getFileCrossCounts"]>>) =>
      c.groups.map((g) => [g.value, g.count, g.distinctItems, g.items]);

    // Parquet and CSV files, in a folder whose name has a quote.
    for (const name of ["overview pairs.parquet", "overview pairs.csv"]) {
      const target = path.join(dir, name);
      const format = name.endsWith(".csv") ? "CSV, HEADER" : "PARQUET";
      await service.run(`COPY (${values}) TO '${target.replace(/'/g, "''")}' (FORMAT ${format})`);
      const counts = await service.getFileCrossCounts(target, "my code", "label");
      assert.strictEqual(counts.rows, 5, name);
      assert.deepStrictEqual(summary(counts), expected, name);
    }

    // A table whose name needs quoting.
    await service.run(`CREATE TABLE "pairs ""x""" AS ${values}`);
    const fromTable = await service.getTableCrossCounts("memory", "main", 'pairs "x"', "my code", "label");
    assert.deepStrictEqual(summary(fromTable), expected);
    await service.run(`DROP TABLE "pairs ""x"""`);
  });

  it("recovers from a bad filter and drops the view and index", async () => {
    const { meta } = (await service.openParquetDirect(file, "q", 100)).statements[0];
    await assert.rejects(
      service.fetchPage(meta.cacheId, 0, 100, undefined, undefined, `"nope" = 1`)
    );
    const ok = await service.fetchPage(meta.cacheId, 0, 100, "k", "asc");
    assert.strictEqual(ok.rows.length, 100);

    await service.dropCache(meta.cacheId);
    await assert.rejects(service.query(`SELECT * FROM "${meta.cacheId}"`));
    const leftovers = await service.query(
      `SELECT table_name FROM duckdb_tables() WHERE table_name LIKE '${meta.cacheId}%'`
    );
    assert.strictEqual(leftovers.length, 0);
  });
});
