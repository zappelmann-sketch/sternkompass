# Referenzwerte für Test A

`jupiter-bochum.json` enthält die Sollwerte für Jupiter und die vier großen Monde, berechnet von [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/) und damit unabhängig von der App. Einheiten und Vorzeichen stehen in der Datei unter `einheiten`.

**Beobachterort:** Sternwarte Bochum, 51,4270239° N, 7,1925852° O ([Wikipedia](https://de.wikipedia.org/wiki/Sternwarte_Bochum)), 154 m über dem Meer (EU-DEM und SRTM über [Open Topo Data](https://www.opentopodata.org/)), abgerufen am 18.12.2026.

| Zeitpunkt | UTC | Was er prüft |
|---|---|---|
| A | 10.01.2027 01:00 | Kallisto steht allein 537″ östlich, Io, Europa und Ganymed westlich. Eine Spiegelung fällt sofort auf. |
| B1 | 10.01.2027 23:30 | Io östlich von Jupiter, kurz vor dem Durchgang |
| B2 | 11.01.2027 01:15 | Io vor der Jupiterscheibe, Europa im Jupiterschatten |
| B3 | 11.01.2027 04:30 | Io westlich von Jupiter, Europa hinter Jupiter, Ganymed im Jupiterschatten |

**Bildorientierung:** `blossesAuge` ist die Ansicht ohne Hilfsmittel mit dem Zenit oben. Auf der Nordhalbkugel steht Osten dabei links, wenn Jupiter im Süden steht. `gespiegelt` vertauscht links und rechts wie ein Zenitspiegel am Teleskop.

**Schatten und Beleuchtung:** `schattenAufJupiter` und `sonnenrichtung` sind aus Positionsvektoren von Horizons gerechnet, ohne Astronomy Engine. Der Schatten liegt auf der abgeplatteten Wolkenoberfläche (1 bar, 71.492 km am Äquator, 66.854 km am Pol). In B1 ist Ios Schatten schon am Rand der Scheibe zu sehen, Io selbst steht noch daneben.

**Beim Vergleichen beachten:**

- Azimut und Höhe gelten ohne Lichtbrechung der Atmosphäre.
- `ost` und `nord` beziehen sich auf den Äquator des Datums. Wer in J2000 rechnet, bekommt bei Kallisto knapp 1″ Unterschied allein durch das Koordinatensystem.

```
node --test tests/reference/referenz.test.mjs    prüft, ob die Daten die beschriebenen Konstellationen zeigen
node tests/reference/horizons-abruf.mjs          holt die Werte neu von Horizons
```
