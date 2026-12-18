# Sternkompass

Eine Himmelskarte fürs Handy, die direkt im Browser läuft. Man hält das Handy an den Himmel, findet Objekte und kann zu ihnen hinfliegen. Die Erde ist der Heimathafen: Jeder Ausflug endet wieder in der Himmelsansicht vom eigenen Standort.

**[Zur App](https://zappelmann-sketch.github.io/sternkompass/)** · [Spezifikation](konzept/spezifikation.md) · [Mitmachen](CONTRIBUTING.md)

> Das Projekt steht am Anfang. Online ist eine erste Fassung des Jupiter-Ablaufs: Sie zeigt den Himmel über einem festen Testort zu vier festen Zeitpunkten, noch ohne Sensoren und ohne eigenen Standort.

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
tests/reference/    Referenzwerte von JPL Horizons, gegen die die App geprüft wird
```

Wie `docs/` im Einzelnen aufgebaut wird, steht in der [Spezifikation](konzept/spezifikation.md).

## Prüfen

```
node --test
```

## Datenschutz

Alle Positionen werden im Browser berechnet. Der eigene Standort verlässt das Gerät nicht.

## Quellen

- Berechnung der Positionen: [Astronomy Engine](https://github.com/cosinekitty/astronomy) von Don Cross, MIT-Lizenz ([Lizenztext](docs/vendor/astronomy.LICENSE))
- Oberflächen von Jupiter, Io, Europa, Ganymed und Kallisto: Karten aus Aufnahmen von Voyager und Galileo, [JPL Solar System Simulator](https://maps.jpl.nasa.gov/tmaps/jupiter.html), Courtesy NASA/JPL-Caltech. Jupiter und Io: Seal, JPL/Caltech, Io auf Grundlage der Karte von Caltech/JPL/USGS; Europa, Ganymed und Kallisto: Caltech/JPL/USGS. Nutzung nach der [JPL Image Use Policy](https://www.jpl.nasa.gov/jpl-image-use-policy/), Einzelnachweise in [LIZENZ.md](docs/daten/mission-v1/LIZENZ.md)
- Referenzwerte: [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/), NASA/JPL
- Koordinaten des Referenzorts: [Sternwarte Bochum](https://de.wikipedia.org/wiki/Sternwarte_Bochum), Wikipedia

## Lizenz

Noch nicht festgelegt.
