/**
 * Helpers for "Cross with" in the Columns panel (combinations of two
 * columns, such as a code and its label).
 */

/** Words that say a column holds a code. */
const CODE_WORDS = new Set(['code', 'cd', 'cod', 'id', 'num', 'no', 'ref', 'sigle', 'abbr', 'abrev', 'key']);
/** Words that say a column holds a label. */
const LABEL_WORDS = new Set([
  'lib', 'libelle', 'label', 'lbl', 'lb', 'desc', 'description', 'nom', 'name',
  'intitule', 'title', 'text', 'txt', 'designation', 'descr',
]);

/** Lowercase words of a column name: snake_case, kebab, spaces, camelCase. */
function words(name: string): string[] {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** The name without its code/label words, and whether it had one. */
function stem(name: string): { stem: string; hasRole: boolean } {
  const all = words(name);
  const rest = all.filter((w) => !CODE_WORDS.has(w) && !LABEL_WORDS.has(w));
  return { stem: rest.join(' '), hasRole: rest.length < all.length };
}

/**
 * Columns that look like the partner of `column`: same name once code and
 * label words are removed ("code_produit" ↔ "lib_produit",
 * "productCode" ↔ "productLabel"). Order of `columns` is kept.
 */
export function suggestCrossColumns(column: string, columns: string[]): string[] {
  const own = stem(column);
  if (!own.stem) {
    return [];
  }
  return columns.filter((c) => {
    if (c === column) {
      return false;
    }
    const other = stem(c);
    return other.stem === own.stem && (own.hasRole || other.hasRole);
  });
}
