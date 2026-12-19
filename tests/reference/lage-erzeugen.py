"""Sollwerte für die Blickrichtung des Handys aus den Lagewinkeln des Browsers (W3C Device Orientation).

Bezug: x = Ost, y = Nord, z = Zenit. Das Gerät liegt anfangs flach mit der Oberkante nach Norden und wird nacheinander
um seine eigenen Achsen gedreht: alpha um z, beta um x, gamma um y. Geblickt wird durch die Rückseite, also entlang -z.
Gerechnet wird mit Drehungen um die jeweils mitgedrehte Achse (Rodrigues), nicht mit der geschlossenen Matrix der Spezifikation.

Aufruf: python tests/reference/lage-erzeugen.py   (braucht numpy)
"""
import json, pathlib
import numpy as np

FAELLE = {  # alpha, beta, gamma, Bildschirmwinkel
    'aufrecht nach Norden': (0, 90, 0, 0), 'aufrecht nach Osten': (270, 90, 0, 0), 'aufrecht nach Süden': (180, 90, 0, 0), 'aufrecht nach Westen': (90, 90, 0, 0),
    'nach Norden, 45 Grad hoch': (0, 135, 0, 0), 'Zenit': (0, 180, 0, 0), 'flach auf dem Tisch': (0, 0, 0, 0),
    'Süden, Jupiterhöhe 51 Grad': (180, 141, 0, 0), 'quer, linke Kante unten': (0, 90, 0, 90), 'quer, rechte Kante unten': (0, 90, 0, 270),
}
zufall = np.random.default_rng(20270110)
for n in range(40):
    FAELLE[f'Zufall {n + 1}'] = (*(round(float(w), 2) for w in (zufall.uniform(0, 360), zufall.uniform(-180, 180), zufall.uniform(-90, 90))), int(zufall.choice([0, 90, 180, 270])))


def drehe(v, achse, grad):
    w = np.radians(grad)
    return v * np.cos(w) + np.cross(achse, v) * np.sin(w) + achse * np.dot(achse, v) * (1 - np.cos(w))


aus = []
for name, (alpha, beta, gamma, schirm) in FAELLE.items():
    achsen = [np.array(a, float) for a in ((1, 0, 0), (0, 1, 0), (0, 0, 1))]
    for nummer, grad in ((2, alpha), (0, beta), (1, gamma)):
        achse = achsen[nummer]
        achsen = [drehe(a, achse, grad) for a in achsen]
    x, y, z = achsen
    # Bildschirmwinkel 90: Gerät gegen den Uhrzeigersinn gedreht, rechte Gerätekante zeigt nach oben
    rechts, oben = drehe(x, z, -schirm), drehe(y, z, -schirm)
    blick = -z
    waagerecht = np.hypot(blick[0], blick[1])
    aus.append({'fall': name, 'alpha': alpha, 'beta': beta, 'gamma': gamma, 'bildschirm': schirm,
                'blick': [round(float(w), 7) + 0 for w in blick], 'oben': [round(float(w), 7) + 0 for w in oben], 'rechts': [round(float(w), 7) + 0 for w in rechts],
                'azimut': round(float(np.degrees(np.arctan2(blick[0], blick[1])) % 360), 5) if waagerecht > 1e-9 else None,
                'hoehe': round(float(np.degrees(np.arctan2(blick[2], waagerecht))), 5) + 0.0})
ziel = pathlib.Path(__file__).parent / 'lage.json'
kopf = {'beschreibung': 'Blickrichtung zu Lagewinkeln des Browsers (Stufe 2). Erzeugt mit tests/reference/lage-erzeugen.py, nicht von Hand ändern.',
        'bezug': 'Vektoren: Ost, Nord, Zenit. blick durch die Geräterückseite; oben und rechts gehören zum Bildschirm nach Drehung um bildschirm (screen.orientation.angle). Winkel in Grad, azimut ab Nord über Ost.'}
ziel.write_text(json.dumps(kopf, ensure_ascii=False, indent=2)[:-2] + ',\n  "faelle": [\n    ' + ',\n    '.join(json.dumps(f, ensure_ascii=False) for f in aus) + '\n  ]\n}\n', encoding='utf-8', newline='\n')
for f in aus[:10]:
    print(f"{f['fall']:28} Azimut {f['azimut']} Höhe {f['hoehe']} oben {f['oben']} rechts {f['rechts']}")
