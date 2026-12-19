"""Sollwerte für das Ausrichten an einem bekannten Stern (Stufe 2).

Modell: Der Kompass liegt um einen festen Winkel daneben (Drehung um den Zenit), die Peilung um einen festen Winkel zu hoch
oder zu tief (Drehung um die waagerechte Bildschirmachse). Beide Fehler bleiben beim Schwenken gleich. Aus einer Peilung auf
einen bekannten Stern folgen beide; danach muss jede andere Lage stimmen.

  richtig = Zenitdrehung(gierung) * gemeldet * Bildschirmdrehung(nick)

gierung: zählt wie das Azimut, also positiv von Nord nach Ost. nick: positiv hebt den Blick zur oberen Bildschirmkante.
Gerechnet wird rückwärts: aus der richtigen Lage und den Fehlern entsteht die gemeldete Lage (Rodrigues-Drehungen).

Aufruf: python tests/reference/ausrichten-erzeugen.py   (braucht numpy)
"""
import json, pathlib
import numpy as np

ZENIT = np.array([0.0, 0.0, 1.0])


def drehe(v, achse, grad):
    w = np.radians(grad)
    return v * np.cos(w) + np.cross(achse, v) * np.sin(w) + achse * np.dot(achse, v) * (1 - np.cos(w))


def lage(azimut, hoehe, verkantung):
    """Blick, oben, rechts; Verkantung im Uhrzeigersinn"""
    a, h = np.radians([azimut, hoehe])
    blick = np.array([np.sin(a) * np.cos(h), np.cos(a) * np.cos(h), np.sin(h)])
    rechts = np.array([np.cos(a), -np.sin(a), 0.0])
    return [blick, drehe(np.cross(rechts, blick), blick, verkantung), drehe(rechts, blick, verkantung)]


def gemeldet(richtig, gierung, nick):
    """Fehler einbauen: erst nick um die eigene rechte Achse zurück, dann gierung um den Zenit zurück"""
    blick, oben, rechts = richtig
    gekippt = [drehe(blick, rechts, -nick), drehe(oben, rechts, -nick), rechts]
    return [drehe(v, ZENIT, gierung) for v in gekippt]


def ablegen(vektoren):
    return dict(zip(('blick', 'oben', 'rechts'), ([round(float(w), 9) + 0 for w in v] for v in vektoren)))


zufall = np.random.default_rng(20270111)
faelle = []
for n in range(30):
    if n == 0: gierung, nick, stern, rolle = 12.0, 2.0, (154.0, 50.0), 0.0
    elif n == 1: gierung, nick, stern, rolle = -3.2, 0.0, (2.0, 35.0), 0.0      # über Nord hinweg
    elif n == 2: gierung, nick, stern, rolle = 0.0, 0.0, (200.0, 40.0), 15.0    # nichts zu korrigieren
    else:
        gierung, nick, rolle = (round(float(zufall.uniform(-g, g)), 3) for g in (170, 5, 35))
        stern = (round(float(zufall.uniform(0, 360)), 3), round(float(zufall.uniform(15, 65)), 3))
    zweite = [round(float(zufall.uniform(*g)), 3) for g in ((0, 360), (-20, 85), (-40, 40))]
    richtig = lage(*zweite)
    faelle.append({'gierung': gierung, 'nick': nick, 'stern': {'azimut': stern[0], 'hoehe': stern[1]},
                   'peilung': ablegen(gemeldet(lage(*stern, rolle), gierung, nick)),
                   'andereLageGemeldet': ablegen(gemeldet(richtig, gierung, nick)), 'andereLageRichtig': ablegen(richtig)})
kopf = {'beschreibung': 'Ausrichten an einem bekannten Stern (Stufe 2). Erzeugt mit tests/reference/ausrichten-erzeugen.py, nicht von Hand ändern.',
        'bezug': 'Vektoren: Ost, Nord, Zenit. Winkel in Grad. gierung zählt wie das Azimut, nick hebt den Blick zur oberen Bildschirmkante. peilung: gemeldete Lage mit dem Stern im Fadenkreuz.'}
(pathlib.Path(__file__).parent / 'ausrichten.json').write_text(json.dumps(kopf, ensure_ascii=False, indent=2)[:-2] + ',\n  "faelle": [\n    ' + ',\n    '.join(json.dumps(f, ensure_ascii=False) for f in faelle) + '\n  ]\n}\n', encoding='utf-8', newline='\n')
print(len(faelle), 'Fälle')
