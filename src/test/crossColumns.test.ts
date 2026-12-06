/**
 * Tests for "Cross with" helpers (src/webview/utils/crossColumns.ts).
 *
 * Run with: npx tsx --test src/test/crossColumns.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert";
import { suggestCrossColumns } from "../webview/utils/crossColumns";

describe("suggestCrossColumns", () => {
  const columns = [
    "code_produit", "lib_produit", "libellé_produit", "produit",
    "productCode", "productLabel", "CD_REGION", "LB_REGION", "region_name",
    "montant", "id",
  ];

  it("pairs a code with its label, whatever the naming style", () => {
    assert.deepStrictEqual(
      suggestCrossColumns("code_produit", columns),
      ["lib_produit", "libellé_produit", "produit"]
    );
    assert.deepStrictEqual(suggestCrossColumns("productCode", columns), ["productLabel"]);
    assert.deepStrictEqual(suggestCrossColumns("lib_produit", columns), ["code_produit", "libellé_produit", "produit"]);
    assert.deepStrictEqual(suggestCrossColumns("CD_REGION", columns), ["LB_REGION", "region_name"]);
  });

  it("suggests nothing for unrelated or role-only names", () => {
    assert.deepStrictEqual(suggestCrossColumns("montant", columns), []);
    assert.deepStrictEqual(suggestCrossColumns("id", columns), []);
  });
});
