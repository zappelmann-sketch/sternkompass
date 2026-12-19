"""Sollwerte für helle Sterne, unabhängig von der App.

Örter, Eigenbewegung und Parallaxe: Hipparcos, neue Reduktion (van Leeuwen 2007), aus dem ESA-Archiv.
Gespeichert werden nur die daraus gerechneten Positionen, nicht der Katalog.
Umrechnung in Azimut und Höhe: Astropy (ERFA) mit Erdorientierung des IERS, ohne Lichtbrechung.

Aufruf: python tests/reference/sterne-abruf.py   (braucht Python mit astropy)
"""
import csv, datetime, io, json, pathlib, urllib.parse, urllib.request
import astropy, astropy.units as u
from astropy.coordinates import AltAz, Distance, EarthLocation, SkyCoord
from astropy.time import Time

HIER = pathlib.Path(__file__).parent
ORT = json.loads((HIER / 'jupiter-bochum.json').read_text(encoding='utf-8'))['ort']
ZEITEN = {'A': '2027-01-10T01:00:00Z', 'B1': '2027-01-10T23:30:00Z', 'B2': '2027-01-11T01:15:00Z', 'B3': '2027-01-11T04:30:00Z',
          'Winterabend': '2026-12-20T21:00:00Z', 'Sommernacht': '2027-07-15T22:00:00Z'}
STERNE = {'Sirius': 32349, 'Arktur': 69673, 'Wega': 91262, 'Capella': 24608, 'Rigel': 24436, 'Prokyon': 37279, 'Beteigeuze': 27989,
          'Atair': 97649, 'Aldebaran': 21421, 'Antares': 80763, 'Spica': 65474, 'Pollux': 37826, 'Fomalhaut': 113368, 'Deneb': 102098,
          'Regulus': 49669, 'Castor': 36850, 'Bellatrix': 25336, 'Elnath': 25428, 'Alnilam': 26311, 'Alioth': 62956, 'Dubhe': 54061,
          'Alkaid': 67301, 'Mirfak': 15863, 'Polaris': 11767}
ARCHIV = 'https://gea.esac.esa.int/tap-server/tap/sync'

frage = f"SELECT hip, ra, dec, plx, pm_ra, pm_de FROM public.hipparcos_newreduction WHERE hip IN ({','.join(map(str, STERNE.values()))})"
text = urllib.request.urlopen(ARCHIV + '?' + urllib.parse.urlencode({'REQUEST': 'doQuery', 'LANG': 'ADQL', 'FORMAT': 'csv', 'QUERY': frage}), timeout=120).read().decode('utf-8')
katalog = {int(z['hip']): {k: float(v) for k, v in z.items()} for z in csv.DictReader(io.StringIO(text))}
ort = EarthLocation.from_geodetic(ORT['laenge'] * u.deg, ORT['breite'] * u.deg, ORT['hoehe'] * u.m)

sterne = {}
for name, hip in STERNE.items():
    k = katalog[hip]
    stern = SkyCoord(ra=k['ra'] * u.deg, dec=k['dec'] * u.deg, pm_ra_cosdec=k['pm_ra'] * u.mas / u.yr, pm_dec=k['pm_de'] * u.mas / u.yr,
                     distance=Distance(parallax=k['plx'] * u.mas), radial_velocity=0 * u.km / u.s, obstime=Time(1991.25, format='jyear', scale='tt'), frame='icrs')
    lage = {}
    for zeit, utc in ZEITEN.items():
        t = Time(utc.rstrip('Z'), scale='utc')
        h = stern.apply_space_motion(new_obstime=t).transform_to(AltAz(obstime=t, location=ort, pressure=0 * u.hPa))
        lage[zeit] = {'azimut': round(float(h.az.deg), 5), 'hoehe': round(float(h.alt.deg), 5)}
    sterne[name] = {'hip': hip, 'lage': lage}

aus = {'beschreibung': 'Unabhängige Sollwerte heller Sterne für Stufe 2. Erzeugt mit tests/reference/sterne-abruf.py, nicht von Hand ändern.',
       'quelle': {'katalog': 'Hipparcos, neue Reduktion (van Leeuwen 2007), Credit: ESA, https://www.cosmos.esa.int/web/hipparcos/hipparcos-2', 'rechnung': f'Astropy {astropy.__version__}', 'abgerufen': datetime.date.today().isoformat()},
       'ort': {k: ORT[k] for k in ('name', 'breite', 'laenge', 'hoehe')},
       'einheiten': 'Grad. Azimut ab Nord über Ost, Höhe ohne Lichtbrechung der Atmosphäre', 'zeiten': ZEITEN, 'sterne': sterne}
(HIER / 'sterne-bochum.json').write_text(json.dumps(aus, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')
for n in ('Polaris', 'Sirius', 'Regulus', 'Wega'):
    print(n, {z: tuple(v.values()) for z, v in sterne[n]['lage'].items()})
print(len(sterne), 'Sterne geschrieben')

# Gegenprobe der Umrechnung: Jupiters astrometrischer Ort von Horizons muss dieselbe Lage ergeben wie bei Horizons selbst
for z in json.loads((HIER / 'jupiter-bochum.json').read_text(encoding='utf-8'))['zeitpunkte']:
    j, t = z['koerper']['jupiter'], Time(z['utc'].rstrip('Z'), scale='utc')
    h = SkyCoord(ra=j['raAstrometrisch'] * u.deg, dec=j['dekAstrometrisch'] * u.deg, frame='icrs').transform_to(AltAz(obstime=t, location=ort, pressure=0 * u.hPa))
    soll = SkyCoord(az=j['azimut'] * u.deg, alt=j['hoehe'] * u.deg, frame=h.frame.replicate_without_data())
    print(f"Gegenprobe Jupiter {z['id']}: {h.separation(soll).arcsec:.2f} Bogensekunden neben Horizons")
