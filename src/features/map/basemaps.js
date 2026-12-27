const streetTile = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const satelliteTile = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

export function makeRasterStyle() {
  return {
    version: 8,
    sources: {
      'basemap-street': {
        type: 'raster', tiles: [streetTile], tileSize: 256, maxzoom: 19,
        attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>',
      },
      'basemap-satellite': {
        type: 'raster', tiles: [satelliteTile], tileSize: 256,
        attribution: 'Sources: <a href="https://www.esri.com/">Esri</a>, DigitalGlobe, GeoEye, i-cubed, USDA FSA, USGS, AEX, Getmapping, Aerogrid, IGN, IGP, swisstopo, and the GIS User Community',
      },
    },
    layers: [
      { id: 'basemap-street', type: 'raster', source: 'basemap-street', layout: { visibility: 'visible' },
        // Muted so the data layers, not the street map, carry the color.
        paint: { 'raster-saturation': -0.85, 'raster-contrast': -0.12, 'raster-brightness-min': 0.38 } },
      { id: 'basemap-satellite', type: 'raster', source: 'basemap-satellite', layout: { visibility: 'none' } },
    ],
  };
}

export function setBasemapVisibility(map, name) {
  const selected = name === 'dark' && !map.getLayer('basemap-dark') ? 'street' : name;
  const resolved = ['street', 'satellite', 'dark'].includes(selected) ? selected : 'street';
  for (const id of ['basemap-street', 'basemap-satellite', 'basemap-dark']) {
    if (map.getLayer(id)) {
      map.setLayoutProperty(id, 'visibility', id === `basemap-${resolved}` ? 'visible' : 'none');
    }
  }
  return resolved;
}
