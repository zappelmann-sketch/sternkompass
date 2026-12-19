import { Body, Equator, Horizon, Observer, SearchAltitude } from '../../vendor/astronomy.mjs';
import { vectorFromAngles } from './lage.mjs';

const BODIES = [
  [Body.Moon, 'mond', 'Mond', '#d2dbe9'],
  [Body.Mercury, 'merkur', 'Merkur', '#d9c7af'],
  [Body.Venus, 'venus', 'Venus', '#fff0c1'],
  [Body.Mars, 'mars', 'Mars', '#ff9c78'],
  [Body.Jupiter, 'jupiter', 'Jupiter', '#ffd89c'],
  [Body.Saturn, 'saturn', 'Saturn', '#e7ca94'],
];

export function planetsAt(date, site) {
  const observer = new Observer(site.latitude, site.longitude, site.height ?? 0);
  return BODIES.map(([body, id, name, color]) => {
    const eq = Equator(body, date, observer, true, true);
    const { azimuth, altitude } = Horizon(date, observer, eq.ra, eq.dec);
    return { id, name, color, azimuth, altitude, vector: vectorFromAngles(azimuth, altitude) };
  });
}

export function nextJupiterRise(date, site) {
  const observer = new Observer(site.latitude, site.longitude, site.height ?? 0);
  return SearchAltitude(Body.Jupiter, observer, +1, date, 3, 0)?.date ?? null;
}
