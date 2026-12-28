// Homes in large projects, summed by town. This stands in for single project markers when the map is zoomed out.

export const HOME_STEPS = Object.freeze([[1, 'rgba(0, 0, 0, 0)', null], [1000, '#c3d2ea', 'Under 1,000 homes'], [3000, '#7d9dce', '1,000 to 2,999 homes'], [Infinity, '#3a62a8', '3,000 homes or more']]);
export const stepColor = (homes) => HOME_STEPS.find(([limit]) => homes < limit)[1];

/** Totals by municipality id. Denied projects are left out. */
export function townTotals(pipeline) {
  const totals = new Map();
  for (const { municipality, status, units } of pipeline) {
    if (status === 'denied') continue;
    const total = totals.get(municipality) ?? { projects: 0, homes: 0 };
    totals.set(municipality, { projects: total.projects + 1, homes: total.homes + (units ?? 0) });
  }
  return totals;
}

/** The middle of a town's largest outline, by area. */
export function townCenter(geometry) {
  const outlines = geometry.type === 'Polygon' ? [geometry.coordinates[0]] : geometry.coordinates.map(([ring]) => ring);
  const measured = outlines.map((ring) => {
    let [area, x, y] = [0, 0, 0];
    const [originX, originY] = ring[0]; // measured from the first corner, so rounding stays small
    for (let index = 1; index < ring.length; index += 1) {
      const [ax, ay] = [ring[index - 1][0] - originX, ring[index - 1][1] - originY];
      const [bx, by] = [ring[index][0] - originX, ring[index][1] - originY];
      const cross = ax * by - bx * ay;
      area += cross; x += (ax + bx) * cross; y += (ay + by) * cross;
    }
    return { area: Math.abs(area), center: area ? [originX + x / (3 * area), originY + y / (3 * area)] : ring[0] };
  });
  return measured.sort((a, b) => b.area - a.area)[0].center;
}

/**
 * Names and totals drawn over the map. Where two would overlap, the town with fewer homes waits until there is room.
 * `towns` is [{ name, detail, about, center, homes }], and `onOpen(town)` runs when one is chosen.
 */
export function mountTownLabels(map, towns, onOpen) {
  const container = map.getContainer?.();
  if (!container?.ownerDocument || typeof map.project !== 'function') return { setVisible() {}, destroy() {} };
  const document = container.ownerDocument;
  const host = document.createElement('div');
  host.className = 'town-labels';
  const labels = [...towns].sort((a, b) => b.homes - a.homes).map((town) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = town.about;
    button.append(Object.assign(document.createElement('strong'), { textContent: town.name }), Object.assign(document.createElement('span'), { textContent: town.detail }));
    button.addEventListener('click', (event) => { event.stopPropagation(); onOpen(town); });
    host.append(button);
    return { town, button };
  });
  container.append(host);
  let sizes = null;
  const place = () => {
    if (host.hidden) return;
    sizes ??= labels.map(({ button }) => [button.offsetWidth, button.offsetHeight]);
    if (!sizes[0]?.[0]) { sizes = null; return; } // not laid out yet
    const taken = [];
    labels.forEach(({ town, button }, index) => {
      const { x, y } = map.project(town.center);
      const [width, height] = sizes[index];
      const box = [x - width / 2 - 3, y - height / 2 - 3, x + width / 2 + 3, y + height / 2 + 3];
      const clear = taken.every((other) => box[2] < other[0] || box[0] > other[2] || box[3] < other[1] || box[1] > other[3]);
      if (clear) taken.push(box);
      button.style.visibility = clear ? 'visible' : 'hidden';
      button.style.transform = `translate(${Math.round(x - width / 2)}px, ${Math.round(y - height / 2)}px)`;
    });
  };
  const remeasure = () => { sizes = null; place(); };
  map.on('move', place);
  map.on('resize', remeasure);
  document.fonts?.ready.then(remeasure);
  place();
  return {
    setVisible(visible) { host.hidden = !visible; place(); },
    destroy() { map.off('move', place); map.off('resize', remeasure); host.remove(); },
  };
}
