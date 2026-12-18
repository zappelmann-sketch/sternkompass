import {
  Body, C_AUDAY, Equator, HelioVector, HorizonFromVector, JupiterMoons, MakeTime, Observer,
  RotateVector, RotationAxis, Rotation_EQJ_HOR, Vector,
} from '../../vendor/astronomy.mjs';

export const BOCHUM = Object.freeze({ latitude: 51.4270239, longitude: 7.1925852, height: 154 });
export const MOONS = Object.freeze(['io', 'europa', 'ganymed', 'kallisto']);

const DEG = Math.PI / 180;
const ARCSECONDS = 3600 / DEG;
const KM_PER_AU = 149597870.7;
const SUN_RADIUS_AU = 0.00465;
// NASA/NSSDCA Jupiter Fact Sheet (1-bar surface) and JPL satellite physical parameters.
const JUPITER_RADIUS_AU = 71492 / KM_PER_AU;
const JUPITER_POLAR_RATIO = 66854 / 71492;
const MOON_RADII_KM = { io: 1821.49, europa: 1560.8, ganymed: 2631.2, kallisto: 2410.3 };

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const scale = (v, factor) => ({ x: v.x * factor, y: v.y * factor, z: v.z * factor });
const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const unit = (v) => scale(v, 1 / Math.hypot(v.x, v.y, v.z));

function shadowOnJupiter(moon, sun, pole, earth, moonRadius) {
  // The axis of the shadow points from the Sun through the moon.
  const sunToMoon = add(moon, scale(sun, -1));
  const ray = unit(sunToMoon);
  // Quadratic for a ray intersecting the oblate 1-bar surface.
  const flattening = 1 / JUPITER_POLAR_RATIO ** 2 - 1;
  const metric = (a, b) => dot(a, b) + flattening * dot(a, pole) * dot(b, pole);
  const a = metric(ray, ray);
  const b = metric(moon, ray);
  const c = metric(moon, moon) - JUPITER_RADIUS_AU ** 2;
  const discriminant = b ** 2 - a * c;
  if (b >= 0 || discriminant < 0) return null;
  const distance = c / (-b + Math.sqrt(discriminant));
  const point = add(moon, scale(ray, distance));
  const normal = add(point, scale(pole, flattening * dot(point, pole)));
  if (dot(normal, add(earth, scale(point, -1))) <= 0) return null;
  const sunDistance = Math.hypot(sunToMoon.x, sunToMoon.y, sunToMoon.z);
  const umbra = moonRadius - distance * (SUN_RADIUS_AU - moonRadius) / sunDistance;
  return { point, umbra: Math.max(0, umbra) };
}

export function jupiterAt(date, site = BOCHUM) {
  const time = MakeTime(date);
  const observer = new Observer(site.latitude, site.longitude, site.height);
  const equator = Equator(Body.Jupiter, time, observer, false, true);
  const rotation = Rotation_EQJ_HOR(time, observer);
  const center = RotateVector(rotation, equator.vec);
  const { lon: azimuth, lat: altitude } = HorizonFromVector(center);
  const az = azimuth * DEG;
  const alt = altitude * DEG;
  const right = [-Math.sin(az), -Math.cos(az), 0];
  const up = [-Math.cos(az) * Math.sin(alt), Math.sin(az) * Math.sin(alt), Math.cos(alt)];
  const forward = [center.x / equator.dist, center.y / equator.dist, center.z / equator.dist];
  const emission = time.AddDays(-equator.dist / C_AUDAY);
  const axis = RotationAxis(Body.Jupiter, emission);
  const pole = RotateVector(rotation, axis.north);
  const nodeRightAscension = axis.ra * 15 * DEG;
  const node = { x: -Math.sin(nodeRightAscension), y: Math.cos(nodeRightAscension), z: 0 };
  const quadrature = {
    x: -axis.north.z * node.y,
    y: axis.north.z * node.x,
    z: axis.north.x * node.y - axis.north.y * node.x,
  };
  const observerDirection = scale(equator.vec, -1);
  const inertialLongitude = Math.atan2(dot(observerDirection, quadrature), dot(observerDirection, node)) / DEG;
  const longitudeDegreesWest = ((axis.spin - inertialLongitude) % 360 + 360) % 360;
  const component = ({ x, y, z }, [a, b, c]) => x * a + y * b + z * c;
  const poleTiltDegrees = Math.atan2(component(pole, right), component(pole, up)) / DEG;
  const moons = JupiterMoons(emission);
  const sunToJupiter = HelioVector(Body.Jupiter, emission);
  const sunDistance = sunToJupiter.Length();
  const sun = RotateVector(rotation, new Vector(-sunToJupiter.x, -sunToJupiter.y, -sunToJupiter.z, time));
  const earth = scale(center, -1);
  const sunUnit = unit(sun);
  const poleDepth = component(pole, forward);

  return {
    azimuth,
    altitude,
    // North pole angle from the zenith toward increasing azimuth.
    poleTiltDegrees,
    centralMeridian: { system: 'III', longitudeDegreesWest },
    poleDirection: { right: component(pole, right), up: component(pole, up), toward: -poleDepth },
    bodyPolarRatio: JUPITER_POLAR_RATIO,
    polarRatio: Math.sqrt(JUPITER_POLAR_RATIO ** 2 * (1 - poleDepth ** 2) + poleDepth ** 2),
    // Components in the unmirrored view: right, toward zenith, toward observer.
    sunDirection: { right: component(sunUnit, right), up: component(sunUnit, up), toward: -component(sunUnit, forward) },
    diameter: 2 * Math.atan2(JUPITER_RADIUS_AU, equator.dist) * ARCSECONDS,
    moons: MOONS.map((id) => {
      const moon = moons[id === 'ganymed' ? 'ganymede' : id === 'kallisto' ? 'callisto' : id];
      const offset = RotateVector(rotation, new Vector(moon.x, moon.y, moon.z, time));

      const depth = component(offset, forward);
      const shadowDepth = (
        sunToJupiter.x * moon.x + sunToJupiter.y * moon.y + sunToJupiter.z * moon.z
      ) / sunDistance;
      const shadowOffset = Math.sqrt(Math.max(0, (moon.x ** 2 + moon.y ** 2 + moon.z ** 2) - shadowDepth ** 2));
      const umbraRadius = JUPITER_RADIUS_AU - shadowDepth * (SUN_RADIUS_AU - JUPITER_RADIUS_AU) / sunDistance;
      const shadow = shadowOnJupiter(offset, sun, pole, earth, MOON_RADII_KM[id] / KM_PER_AU);
      const shadowDistance = shadow ? equator.dist + component(shadow.point, forward) : 0;
      return {
        id,
        radius: Math.atan2(MOON_RADII_KM[id] / KM_PER_AU, equator.dist + depth) * ARCSECONDS,
        // Center and umbral radius in arcseconds, in the unmirrored view.
        shadow: shadow && {
          right: Math.atan2(component(shadow.point, right), shadowDistance) * ARCSECONDS,
          up: Math.atan2(component(shadow.point, up), shadowDistance) * ARCSECONDS,
          radius: Math.atan2(shadow.umbra, shadowDistance) * ARCSECONDS,
        },
        right: Math.atan2(component(offset, right), equator.dist + depth) * ARCSECONDS,
        up: Math.atan2(component(offset, up), equator.dist + depth) * ARCSECONDS,
        behind: depth > 0,
        eclipsed: shadowDepth > 0 && shadowOffset < umbraRadius,
      };
    }),
  };
}

export function angularDifference(a, b) {
  return ((a - b + 540) % 360) - 180;
}
