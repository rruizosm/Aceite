// Lidl replaced the flat food categories with roots containing subcategories.
// Identify the three food families by name and check every leaf in them before
// declaring the source empty. Three empty subcategories alone are not enough.
export async function probeLidlCatalog({ storeId, roots, leaves, fetchLeaf }) {
  const families = [/\bpan(?:aderia)?\b/, /\bfrutas?\b/, /\bcarne\b/];
  const normalize = (name) => String(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const groups = families.map((family) => {
    const matches = roots.filter((root) => family.test(normalize(root.name)));
    return matches.length === 1
      ? leaves.filter((leaf) => leaf.rootId === String(matches[0].id))
      : [];
  });
  const results = new Map();
  // An unknown tree needs the complete crawl; never infer absence from it.
  if (groups.some((group) => !group.length)) return results;
  const candidates = [...groups.map((group) => group[0]), ...groups.flatMap((group) => group.slice(1))];
  for (const leaf of candidates) {
    const rows = await fetchLeaf(leaf);
    results.set(leaf.id, rows);
    if (rows.length) return results;
  }
  throw new Error(`LIDL_CATALOG_EMPTY ${storeId}: pan, fruta y carne vacíos tras reintentos; no se publica`);
}
