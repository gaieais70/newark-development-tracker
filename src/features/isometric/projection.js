const EARTH_RADIUS_METERS = 6378137;
const DEGREES_TO_RADIANS = Math.PI / 180;

export function projectLocalMeters([longitude, latitude], [originLongitude, originLatitude]) {
  const latitudeRadians = originLatitude * DEGREES_TO_RADIANS;
  return [
    (longitude - originLongitude) * DEGREES_TO_RADIANS * EARTH_RADIUS_METERS * Math.cos(latitudeRadians),
    (latitude - originLatitude) * DEGREES_TO_RADIANS * EARTH_RADIUS_METERS,
  ];
}

export function unprojectLocalMeters([east, north], [originLongitude, originLatitude]) {
  const latitudeRadians = originLatitude * DEGREES_TO_RADIANS;
  return [
    originLongitude + east / (EARTH_RADIUS_METERS * Math.cos(latitudeRadians)) / DEGREES_TO_RADIANS,
    originLatitude + north / EARTH_RADIUS_METERS / DEGREES_TO_RADIANS,
  ];
}
