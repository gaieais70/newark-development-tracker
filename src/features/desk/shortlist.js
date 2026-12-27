// Saved sites, kept in this browser only.

const KEY = 'desk-shortlist-v1';
const MAX_SITES = 50;
export const siteId = (points) => points.map((point) => point.map((value) => value.toFixed(6)).join(',')).join(';');

const validPoint = (point) => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite);
const valid = (item) => item && typeof item === 'object' && typeof item.name === 'string' && Array.isArray(item.points) && item.points.length > 0 && item.points.every(validPoint) && item.facts && typeof item.facts === 'object';

export function createShortlist(storage) {
  let items = [];
  let persistent = true;
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? '[]');
    if (Array.isArray(saved)) items = saved.filter(valid).map((item) => ({ ...item, id: siteId(item.points) }));
  } catch { persistent = false; }
  const write = () => { try { storage.setItem(KEY, JSON.stringify(items)); persistent = true; } catch { persistent = false; } };
  return {
    all: () => items,
    isPersistent: () => persistent,
    /** Saving the same lots again updates the entry, and keeps its model when the new one has none. */
    save(entry) {
      const id = siteId(entry.points);
      const previous = items.find((item) => item.id === id);
      if (!previous && items.length >= MAX_SITES) return { ok: false, message: `The shortlist holds ${MAX_SITES} sites. Remove one first.` };
      const next = { ...entry, id, model: entry.model ?? previous?.model ?? null };
      items = previous ? items.map((item) => (item.id === id ? next : item)) : [...items, next];
      write();
      return { ok: true, message: `${previous ? 'Updated' : 'Saved'} ${entry.name}.${persistent ? '' : ' This browser blocks storage, so it will be lost when the page closes.'}` };
    },
    remove(id) { items = items.filter((item) => item.id !== id); write(); },
  };
}
