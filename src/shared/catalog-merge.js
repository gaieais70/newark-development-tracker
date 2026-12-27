const list = (value) => (Array.isArray(value) ? value : []);
const idsOf = (records) => new Set(list(records).map((record) => record?.id).filter((id) => typeof id === 'string' && id));

/** Bundled records followed by imported ones; an imported record replaces a bundled record with the same ID. */
export function mergeCatalog(bundled, imported) {
  const importedRecords = list(imported);
  if (!importedRecords.length) return list(bundled);
  const importedIds = idsOf(importedRecords);
  return [...list(bundled).filter((record) => !importedIds.has(record?.id)), ...importedRecords];
}

/** Features of a bundled collection that no imported record replaces. */
export function unreplacedFeatures(features, imported) {
  const importedIds = idsOf(imported);
  return list(features).filter((feature) => !importedIds.has(feature?.properties?.appId ?? feature?.id));
}
