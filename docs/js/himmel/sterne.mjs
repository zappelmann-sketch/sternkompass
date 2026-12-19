import { BaryState, Body, C_AUDAY, MakeTime, Observer, Rotation_EQJ_HOR } from '../../vendor/astronomy.mjs';
import catalog from '../../daten/hyg-v41/katalog.mjs';
import { anglesFromVector } from './lage.mjs';

const MAS = Math.PI / (180 * 3600000);
const J2000 = catalog.map(([hip, name, ra, dec, pmra, pmdec, magnitude, colorIndex]) => {
  const alpha = ra * Math.PI / 12;
  const delta = dec * Math.PI / 180;
  const sinA = Math.sin(alpha);
  const cosA = Math.cos(alpha);
  const sinD = Math.sin(delta);
  const cosD = Math.cos(delta);
  // HYG μα* is already the tangential component, including cos(declination).
  return {
    hip, name, magnitude, colorIndex,
    x: cosD * cosA, y: cosD * sinA, z: sinD,
    vx: (-pmra * sinA - pmdec * cosA * sinD) * MAS,
    vy: (pmra * cosA - pmdec * sinA * sinD) * MAS,
    vz: pmdec * cosD * MAS,
  };
});

export function starsAt(date, site) {
  const time = MakeTime(date);
  const observer = new Observer(site.latitude, site.longitude, site.height ?? 0);
  const [[r00, r01, r02], [r10, r11, r12], [r20, r21, r22]] = Rotation_EQJ_HOR(time, observer).rot;
  const earth = BaryState(Body.Earth, time);
  const ax = earth.vx / C_AUDAY;
  const ay = earth.vy / C_AUDAY;
  const az = earth.vz / C_AUDAY;
  const years = time.tt / 365.25;
  return J2000.map((star) => {
    const x = star.x + years * star.vx + ax;
    const y = star.y + years * star.vy + ay;
    const z = star.z + years * star.vz + az;
    const length = Math.hypot(x, y, z);
    // Astronomy Engine is north/west/up. The map uses east/north/up.
    const vector = {
      x: -(r01 * x + r11 * y + r21 * z) / length,
      y: (r00 * x + r10 * y + r20 * z) / length,
      z: (r02 * x + r12 * y + r22 * z) / length,
    };
    return {
      hip: star.hip, name: star.name, magnitude: star.magnitude, colorIndex: star.colorIndex,
      ...anglesFromVector(vector), vector,
    };
  });
}
