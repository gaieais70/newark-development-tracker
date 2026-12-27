const managedMaps = new WeakSet();

// Clicks prefer the most specific record under the cursor: a point record over a parcel, a parcel over a
// census tract, and a tract over the broad incentive zones and municipal outlines drawn on top of it.
const KIND_RANK = { permit: 0, project: 0, vacancy: 0, housing_site: 0, 'housing-site': 0, building: 1, pilot: 1, tract: 2, oz: 3, uez: 4, municipality: 5, municipalities: 5, boundary: 5 };
function kindOf(feature) {
  const kind = feature?.properties?.kind;
  if (typeof kind === 'string' && kind in KIND_RANK) return kind;
  const prefix = String(feature?.properties?.appId ?? '').split(':')[0];
  return prefix in KIND_RANK ? prefix : null;
}
/** Rendered features ordered by specificity; features of equal rank keep their rendered (top-first) order. */
export function rankFeatures(features) {
  return (Array.isArray(features) ? features : [])
    .map((feature, index) => {
      const rank = KIND_RANK[kindOf(feature)] ?? 2.5;
      const area = ['Polygon', 'MultiPolygon'].includes(feature?.geometry?.type);
      return { feature, index, rank: rank === 0 && area ? 1 : rank };
    })
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ feature }) => feature);
}

export function hasCentralMapSelection(map) {
  return managedMaps.has(map);
}

export function installMapSelection(map, store, isRegisteredId, { isSuspended = () => false } = {}) {
  if (!map?.on || !map?.off || !map?.queryRenderedFeatures || managedMaps.has(map)) return () => {};
  managedMaps.add(map);
  const onClick = (event) => {
    if (!event?.point || isSuspended(event)) return;
    let features;
    try { features = map.queryRenderedFeatures(event.point); }
    catch { return; }
    for (const feature of rankFeatures(features)) {
      const id = feature?.properties?.appId;
      if (typeof id !== 'string' || !id || !isRegisteredId(id)) continue;
      store.dispatch({ type: 'SELECT', id });
      return;
    }
  };
  map.on('click', onClick);
  return () => {
    map.off('click', onClick);
    managedMaps.delete(map);
  };
}
