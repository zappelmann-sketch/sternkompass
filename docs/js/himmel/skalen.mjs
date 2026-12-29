const ROSE = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

export const wrapAzimuth = degrees => (degrees % 360 + 360) % 360;
export const directionName = degrees => ROSE[Math.floor((wrapAzimuth(degrees) + 11.25) / 22.5) % 16];

// The strip starts at -60° and repeats north once beyond each end of the viewport.
export const compassPosition = azimuth => -(60 + wrapAzimuth(azimuth)) * 100 / 480;
export const altitudePosition = altitude => (altitude - 90) * 100 / 180;

export function altitudeReading(altitude) {
  return { position: altitudePosition(altitude), label: Math.round(altitude) + '°' };
}

export function compassReading(azimuth, altitude, known) {
  if (!known) return { mode: 'unknown', label: 'Richtung unbekannt' };
  const position = compassPosition(azimuth);
  if (altitude >= 85) return { mode: 'zenith', label: 'Zenit', position };
  return {
    mode: 'normal', position,
    label: (Math.round(wrapAzimuth(azimuth)) % 360) + '° ' + directionName(azimuth),
  };
}
