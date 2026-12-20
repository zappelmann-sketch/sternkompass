# Sternkompass

Eine Himmelskarte fürs Handy, die direkt im Browser läuft. Man hält das Handy an den Himmel, findet Objekte und kann zu ihnen hinfliegen. Die Erde ist der Heimathafen: Jeder Ausflug endet wieder in der Himmelsansicht vom eigenen Standort.

**[Zur App](https://zappelmann-sketch.github.io/sternkompass/)** · [Spezifikation](konzept/spezifikation.md) · [Mitmachen](CONTRIBUTING.md)

> Stand: Stufe 1 ist fertig, Stufe 2 in Arbeit. Die Karte zeigt den Himmel von jetzt mit Sternen, Mond und Planeten, auf Wunsch für den eigenen Standort. Im Zeigemodus folgt sie der Ausrichtung des Handys, sonst bewegt man sie durch Wischen. Weil der Kompass im Handy oft mehrere Grad danebenliegt, lässt sich die Karte an einem bekannten Stern ausrichten und an einem zweiten nachmessen, auf Wunsch mit Selbstauslöser. Zum Zielen und Fotografieren legt die App auf Knopfdruck das Bild der Rückkamera hinter die Karte, mit Zoom bis 8×; es bleibt auf dem Gerät. Darin erkennt sie auf Wunsch die Sterne, kreist sie ein, benennt sie und richtet die Karte daran aus, unabhängig vom Kompass. Der Feldtest unter freiem Himmel läuft.

## Was entsteht

1. **Jupiter ohne Sensoren:** Jupiter antippen, hinfliegen und Io, Europa, Ganymed und Kallisto an ihren berechneten Positionen sehen, auch im roten Nachtmodus.
2. **Zeigemodus:** Die Karte folgt der Ausrichtung des Handys; ausgerichtet wird an einem bekannten Stern.
3. **Milchstraße:** frei erkundbar, mit echten Sternen aus dem Gaia-Katalog der ESA.

Jede Stufe beginnt erst, wenn die vorige abgenommen ist.

## Lokal starten

Gebraucht wird nur [Node.js](https://nodejs.org). Es gibt keinen Build-Schritt und keine Abhängigkeiten zum Installieren.

```
git clone https://github.com/zappelmann-sketch/sternkompass.git
cd sternkompass
node tools/server.mjs --open
```

Der Server zeigt auch die Adresse für das Handy im selben WLAN an. Kompass, Lagesensoren und Standort gibt der Browser aber nur über HTTPS frei, also über die veröffentlichte App.

## Aufbau

```
docs/               die App, so wie GitHub Pages sie ausliefert
konzept/            die Spezifikation
tools/              lokaler Webserver
tests/              Prüfungen des Rechenkerns
tests/reference/    unabhängige Referenzwerte (JPL Horizons, Astropy), gegen die die App geprüft wird
```

Wie `docs/` im Einzelnen aufgebaut wird, steht in der [Spezifikation](konzept/spezifikation.md).

## Prüfen

```
node --test
```

## Datenschutz

Alle Positionen werden im Browser berechnet. Nach dem Standort fragt die App erst, wenn man auf „Mein Standort“ tippt. Er wird auf rund einen Kilometer gerundet, bleibt im Browser auf dem Gerät und lässt sich mit „Standort vergessen“ wieder löschen. Die Lagesensoren liest die App nur im Zeigemodus und nur, solange die Seite sichtbar ist; ihre Werte werden weder gespeichert noch übertragen. Den Testbericht zum Ausrichten legt die App nur in die Zwischenablage, ohne Standort und ohne Blickrichtung.

## Quellen

- Berechnung der Positionen: [Astronomy Engine](https://github.com/cosinekitty/astronomy) von Don Cross, MIT-Lizenz ([Lizenztext](docs/vendor/astronomy.LICENSE))
- Oberflächen von Jupiter, Io, Europa, Ganymed und Kallisto: Karten aus Aufnahmen von Voyager und Galileo, [JPL Solar System Simulator](https://maps.jpl.nasa.gov/tmaps/jupiter.html), Courtesy NASA/JPL-Caltech. Jupiter und Io: Seal, JPL/Caltech, Io auf Grundlage der Karte von Caltech/JPL/USGS; Europa, Ganymed und Kallisto: Caltech/JPL/USGS. Nutzung nach der [JPL Image Use Policy](https://www.jpl.nasa.gov/jpl-image-use-policy/), Einzelnachweise in [LIZENZ.md](docs/daten/mission-v1/LIZENZ.md)
- Sterne: [HYG 4.1](https://github.com/astronexus/HYG-Database/blob/3bf37f4b2d5460e1278286320d1d62fab9b493c1/hyg/README.md) von David Nash (Astronexus), CC BY-SA 4.0. Teilmenge bis V = 5,0 mag mit reduzierten Spalten und geläufigen deutschen Namen. [Lizenz und Änderungen](docs/daten/hyg-v41/LIZENZ.md)
- Referenzwerte: [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/), NASA/JPL
- Koordinaten des Referenzorts: [Sternwarte Bochum](https://de.wikipedia.org/wiki/Sternwarte_Bochum), Wikipedia

## Lizenz

Noch nicht festgelegt.
