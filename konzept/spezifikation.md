# Sternkompass – Startbriefing für Claude und Codex

18.12.2026

## Auftrag an Claude in VS Code

Du startest im Projektordner von Sternkompass eine neue Session und arbeitest dort gemeinsam mit Codex, der in derselben VS-Code-Instanz läuft. Dieses Dokument ist dein vollständiges Startbriefing; es entstand im Gespräch zwischen Projektleitung, Planungsassistenz (eine KI, sie schreibt den Prompt für Codex) und Claude.

1. Lies dieses Briefing komplett, bevor du irgendetwas im Ordner anlegst.
2. Lege das öffentliche GitHub-Repository mit GitHub Pages an (Abschnitt „Repository und Veröffentlichung“).
3. Lege dieses Briefing als `konzept/spezifikation.md` ab. Das ist die **einzige** gemeinsame Spezifikation für Codex und Claude; es gibt keine zweite, leicht abweichende Prompt-Fassung im Projekt.
4. Lege `PROGRESS.md` im Wurzelordner an (Aufbau siehe unten).
5. Bestehende Regeldateien (`CLAUDE.md`, `AGENTS.md`) bleiben unverändert. Den Codex-Prompt liefert die Planungsassistenz über die Projektleitung; er verweist auf `konzept/spezifikation.md`.
6. Die Projektleitung moderiert. Bei Widersprüchen zwischen Spezifikation und Codex-Prompt fragst du sie, statt selbst zu entscheiden.

## Repository und Veröffentlichung

Sternkompass ist ein öffentliches Projekt: Jeder soll es im Browser nutzen und Freunde oder Kollegen sollen mitarbeiten können. Die Projektleitung hat die Veröffentlichung über ein öffentliches Repository mit GitHub Pages freigegeben.

- **Repository:** öffentlich, `zappelmann-sketch/sternkompass`, Standardbranch `main`. Claude in VS Code legt es an (`git init`, erster Commit, Push).
- **GitHub Pages:** liefert echtes HTTPS, das Kompass, Lagesensoren und Standort im Browser brauchen. Wie bei Krümelwerk wird der Ordner `docs/` aus `main` ausgeliefert; dort liegt nur die App selbst.
- **`.nojekyll`:** leere Datei in `docs/`, damit GitHub keinen Jekyll-Lauf macht. Ein Deployment dauert dann meist ein bis zwei Minuten.
- **Versionsnummer:** sichtbar in der App (z. B. im Menü), bei jedem Deployment erhöht. So sieht man auf dem Handy sofort, ob die neue Fassung da ist oder der Cache noch die alte zeigt.
- **Für Mitwirkende:** `README.md` mit Projektziel, Live-Link, Startanleitung und Aufbau; `CONTRIBUTING.md` verweist auf `konzept/spezifikation.md`. `PROGRESS.md` ist ein internes Arbeitsprotokoll und bleibt lokal. Lizenz legt die Projektleitung fest.
- **Datenschutz:** Echte Standorte und persönliche Angaben kommen nie ins Repository, in Commits oder ins Testprotokoll. Der Standort bleibt im Browser auf dem Handy.

Lokal entwickeln geht ohne Zertifikat: Die Astronomie- und Touch-Tests brauchen keine Sensoren. Für schnelle Sensortests im WLAN kann man in Chrome auf dem Handy unter `chrome://flags` die lokale Adresse als sicher markieren; der eigentliche Feldtest läuft über die Pages-Adresse.

## Technischer Aufbau nach Krümelwerk-Vorbild

Sternkompass ist eine moderne Web-App und folgt technisch dem Projekt [zappelmann-sketch/kruemelwerk](https://github.com/zappelmann-sketch/kruemelwerk): ES-Module ohne Build-Schritt, ausgeliefert aus `docs/`, lokal über einen kleinen Node-Server. Wer unsicher ist, wie etwas gemeint ist, schaut dort nach.

```
docs/                 die App, so wie GitHub Pages sie ausliefert
  index.html          Einstieg
  manifest.webmanifest, sw.js   installierbar, offline nutzbar
  js/kern/            Zustand (Zeit, Ort, Nachtmodus), Router, Einstellungen
  js/himmel/          Rechenkern ohne DOM: Ephemeriden, Koordinaten, Sternauswahl
  js/grafik/          WebGL-Darstellung: Himmel, Planeten, Monde, Milchstraße
  js/sensoren/        Ausrichtung, Kalibrierung, Wake Lock, Vollbild
  js/ansichten/       eine Datei je Ansicht (Himmel, Jupiter, Milchstraße, Menü)
  css/                Design-Tokens, Tag- und Nachtpalette
  vendor/             Astronomy Engine, Grafikbibliothek, mit Lizenzdateien
  daten/              Sternkatalog, Texturen, mit Quellen
konzept/spezifikation.md   diese Spezifikation
tools/                server.mjs, Tests, Rundgang im kopflosen Browser
tests/reference/      Horizons-Referenzwerte (Claude)
PROGRESS.md
```

- **Modern und installierbar:** Web-App-Manifest und Service Worker; nach dem ersten Laden läuft Sternkompass draußen ohne Netz und lässt sich zum Startbildschirm hinzufügen.
- **Rechenkern getrennt von der Darstellung:** `js/himmel/` hat keinen DOM-Zugriff und wird mit `node --test` geprüft, wie der Rechenkern von Krümelwerk.
- **Prüfen:** `node --test` für den Rechenkern, ein Rundgang im kopflosen Browser für Konsolenfehler, fehlende Dateien und Ladezeit.
- **Barrierefreiheit:** Ziel WCAG 2.2 AA wie bei Krümelwerk, so weit es eine Himmelskarte zulässt; Bedienelemente mindestens 44 × 44 Pixel.

## Gestaltung und Realismus

Sternkompass soll grafisch etwas hermachen und das Thema tragen: Weltall, Raumfahrt, unentdeckte Welten. Realismus und Stil stehen gleichrangig an erster Stelle, die Karte muss draußen aber immer benutzbar bleiben.

- **Darstellung per WebGL:** flüssige 60 Bilder pro Sekunde auf einem aktuellen Android-Handy als Ziel; die Grafikbibliothek (z. B. three.js) liegt versioniert in `vendor/`.
- **Sterne:** Farbe aus dem Farbindex (rötlich bis bläulich-weiß), Größe und Glanz nach Helligkeit, leichtes Funkeln nahe am Horizont; keine gleichförmigen weißen Punkte.
- **Himmel:** Dämmerungsverlauf nach Sonnenstand, Horizont mit dezenter Silhouette, Milchstraßenband im Hintergrund.
- **Jupiter:** echte Oberflächentextur aus frei lizenzierten Missionsdaten (z. B. NASA Cassini oder Juno), Abplattung, Wolkenbänder, Schatten der Monde bei Durchgängen; die Monde ebenfalls mit Textur.
- **Flug zu Jupiter:** weicher Kameraflug statt Schnitt; der Zeitpunkt bleibt währenddessen fest.
- **Typografie und Oberfläche:** ruhig und dunkel, ein klarer Weltraum-Stil; Bedienelemente treten zurück, der Himmel steht im Vordergrund.
- **Nachtmodus hat Vorrang:** Alle Effekte gibt es auch in der roten Nachtpalette; was dort zu hell wäre, wird abgeschaltet.
- **Bildquellen:** jede Textur und jeder Katalog mit Urheber und Lizenz in der App und im README, wie die Bildnachweise bei Krümelwerk.
- **Leistung vor Effekt:** Wird das Handy zu langsam, schaltet die App Effekte stufenweise ab, nie die Positionsgenauigkeit.

## Projekt Sternkompass

Sternkompass ist eine Himmelskarte fürs Handy, die direkt im Browser läuft (mobile Web-App, kein nativer Build). Man hält das Handy an den Himmel, findet Objekte und kann zu ihnen hinfliegen. Die Erde ist der Heimathafen: Jeder Ausflug endet wieder in der Himmelsansicht vom eigenen Standort.

Die Ausbaustufen:

- **Stufe 1:** Jupiter ohne Sensoren – Rechnung, Tippen, Flug, Monde, Zustand und Nachtmodus stimmen bei festem Ort, fester Zeit und festem Blick.
- **Stufe 2:** Zeigemodus – Ausrichtung per Sensoren und Sternkalibrierung, Feldtest draußen.
- **Stufe 3:** Frei erkundbare Milchstraße mit echten Gaia-Katalogsternen.

Jede Stufe beginnt erst, wenn die vorige abgenommen ist.

## Meilenstein 1: Jupiter-Feldtest

Der erste Test findet draußen unter echtem Himmel statt und ist bestanden, wenn dieser Ablauf ohne Fehler durchläuft:

1. Handy Richtung Jupiter halten; die Himmelsansicht folgt der Ausrichtung.
2. Den Lichtpunkt von Jupiter antippen: Er wird ausgewählt und benannt.
3. Doppeltipp: Die Ansicht fliegt zu Jupiter.
4. Dort stehen Io, Europa, Ganymed und Kallisto an ihren Positionen für denselben Zeitpunkt wie die Himmelsansicht.
5. Zurück zum Himmel: Uhrzeit und roter Nachtmodus bleiben exakt erhalten.

Ohne Kompassfreigabe (Sensorrecht verweigert oder nicht vorhanden) funktioniert derselbe Ablauf per Wischen. Die Ansicht kennzeichnet sichtbar, ob sie wie mit bloßem Auge oder gespiegelt wie in einem Teleskop zeigt; Standard ist bloßes Auge.

## Meilenstein 2: Milchstraße

Nach dem Jupiter-Test folgt eine frei erkundbare Milchstraße. Echte Sterne aus dem Gaia-Katalog der ESA und die modellierte Spiralstruktur bleiben für den Nutzer immer unterscheidbar, etwa durch Darstellung, Legende oder Umschalter. Die Erde bleibt Heimathafen und Rücksprungpunkt. Details werden nach dem Feldtest festgelegt.

## Technische Leitplanken

- **Ephemeriden:** Astronomy Engine (JavaScript) berechnet Jupiter und die vier großen Monde für Ort und Zeit. Keine eigene Rechnung im ersten Feldtest.
- **Gegenprobe:** JPL Horizons ist die unabhängige Referenz; Stellarium dient zur schnellen Sichtkontrolle.
- **Offline:** Alle Positionen werden lokal im Browser gerechnet, damit es draußen ohne Netz läuft.
- **Globaler Zustand:** Uhrzeit, Standort und Nachtmodus liegen in einem zentralen Zustand. Jede Ansicht liest ihn nur, deshalb geht beim Wechsel nichts verloren.
- **Sensoren:** Nur über HTTPS (GitHub Pages). Auf Android Chrome `deviceorientationabsolute` für echten Nordbezug nutzen; auf iOS Freigabe per Nutzergeste. Liefert der Browser keine brauchbare absolute Orientierung, gibt es **keinen vorgetäuschten Nordpfeil**, sondern Sternausrichtung oder Wischen.
- **Kalibrierung:** Hauptweg ist ein bekannter Stern im Fadenkreuz plus Tipp auf „Ausrichten“. Das korrigiert nur den Einrichtungsversatz der Ansicht, nicht das Magnetometer. Die Acht-Bewegung erscheint nur als Hinweis, wenn der Kompass springt.
- **Kameradurchsicht (Ergänzung zu Stufe 2):** Auf Knopfdruck liegt das Bild der Rückkamera hinter der Karte, gezeichnete Sterne bleiben durchsichtig darüber. Es dient zum Zielen auf den echten Stern und für Fotos. Alles bleibt auf dem Gerät; im Nachtmodus ist auch das Kamerabild rot. Zoom bis 8×, Kamerabild und Karte gemeinsam. Auf Knopfdruck erkennt die App die Sterne im Kamerabild, benennt sie und richtet die Karte daran aus. Danach folgt sie dem Lagekreisel statt dem Kompass.
- **Kompassband und Neigungsskala:** Im Zeigemodus zeigt die Karte oben die Richtung und links die Höhe der Bildmitte über dem Horizont. Beide Skalen folgen der geglätteten, gegebenenfalls korrigierten Kartenlage auch beim Kamerazoom. Ohne bekannte Richtung steht dort „Richtung unbekannt“, die Höhe erscheint ab dem ersten Lagewert. Ab 85° Höhe wird das Band abgeblendet und zeigt „Zenit“. Fotos enthalten keine Skalen.
- **Querformat auf Handys:** Bis 560 Pixel Fensterhöhe füllt die Karte im Querformat das Fenster. Der runde Menüknopf rechts öffnet die Bereichsleiste, daneben erscheint der zuletzt benutzte Bereich. Nur dessen Inhalt scrollt. Ein Tipp auf die freie Karte oder den Menüknopf schließt alles. Im Zeigemodus mit laufender Kamera sind „Sterne erkennen“ und „Foto“ direkt auf der Karte erreichbar. Beim Drehen bleiben Kamera, Ausrichtung, Zoom und Einstellungen erhalten.
- **Nachtmodus:** Himmelsfarben und Darstellung sind getrennt. Sterne und Schrift in dunklem Rot, Markierungen in etwas hellerem Rot. Karte, Menüs, Ladeanzeige und Übergänge ziehen mit: kein weißer Ladeblitz, kein helles Bild beim Wechsel.
- **Helligkeitsregler:** im kleinen Nachtmenü, dunkel voreingestellt, groß genug für Handschuhe. Der Browser kann die Display-Hintergrundbeleuchtung nicht steuern, daher beim ersten Einschalten ein einmaliger Hinweis, die Systemhelligkeit herunterzudrehen.
- **Vollbild:** eigene Vollbildtaste im Erdmodus, beim Nachtmodus nicht erzwungen. Erlaubt der Browser es nicht, bleibt die Karte benutzbar und der Nachtmodus an.
- **Display wach halten:** Wake Lock als Schalter, aktiv nur solange die Seite sichtbar ist. Ohne Unterstützung läuft die Karte normal weiter.
- **Standort:** Der echte Standort bleibt im Browser und landet nie im Repository oder Protokoll.

## Rollen und Zusammenarbeit

Codex baut, Claude prüft; niemand fasst eine Datei an, die gerade dem anderen gehört.

| Wer | Aufgabe | Darf ändern |
| --- | --- | --- |
| Codex | Baut zuerst den kompletten Jupiter-Ablauf (Ansicht, Tippen, Flug, Monde, Zustand, Nachtmodus) | Dateien, die er in PROGRESS.md für sich eingetragen hat |
| Claude | Prüft Himmelspositionen und Mondstellungen gegen Horizons, erstellt Referenzdaten und Testfälle | Zunächst nur lesend; Änderungen nur an Dateien, die ausdrücklich an Claude übergeben sind |
| Projektleitung | Moderiert, entscheidet Konflikte, macht den Feldtest draußen | alles |
| Planungsassistenz (KI) | Schreibt den Codex-Prompt, plant die nächsten Schritte | – (arbeitet über die Projektleitung) |

Regeln für Claude:

- Erst lesend prüfen, Befunde in PROGRESS.md mit Datei und Zeile oder Funktion melden.
- Änderungen erst, wenn die betroffenen Dateien in PROGRESS.md ausdrücklich an Claude übergeben sind.
- Eigene Referenz- und Testdaten nur in einem eigenen Bereich, z. B. `tests/reference/`, den Claude in PROGRESS.md für sich einträgt.
- Die eigenen Claude-Regeln bleiben unverändert gültig.

## PROGRESS.md – Aufbau

PROGRESS.md im Wurzelordner ist die einzige Stelle, an der Zuständigkeiten stehen. Oben die Aufgabentabelle, darunter das Testprotokoll. Codex trägt **vor** dem Bearbeiten ein, welche Dateien er übernimmt; erst dann fasst er sie an. Ist eine Aufgabe fertig, wird die Zuständigkeit freigegeben.

```markdown
# Sternkompass – Progress

## Aufgaben
| Aufgabe | Verantwortlich | Betroffene Dateien | Status | Nächster Schritt |
|---|---|---|---|---|
| Jupiter-Ablauf Grundgerüst | Codex | src/... | in Arbeit | ... |
| Referenzdaten Horizons | Claude | tests/reference/ | offen | Testzeitpunkte festlegen |

## Befunde (Claude, nur lesend)
- [Datum] Datei:Zeile – Befund – Vorschlag

## Übergaben
- [Datum] Datei X von Codex an Claude übergeben (Grund)

## Testprotokoll
| Datum/Uhrzeit (UTC) | Ort | Ansicht | Objekt | Soll (Horizons) | Ist (App) | Restfehler ° | Bemerkung |
|---|---|---|---|---|---|---|---|
```

Statuswerte: offen, in Arbeit, zur Prüfung, erledigt, blockiert.

## Testplan

Zuerst wird die Rechnung sensorfrei geprüft, dann die Ausrichtung draußen; so bleiben Rechen- und Ausrichtungsfehler getrennt.

1. **Test A – lokal, ohne Sensoren:** fester öffentlicher Referenzort (Sternwarte Bochum), feste UTC-Zeit, fester Blickwinkel. Die App-Positionen von Jupiter und Monden werden mit den Horizons-Referenzwerten verglichen, dazu der Touch-Ablauf (Tippen, Doppeltipp, Rückweg). Ein echter Standort wird dafür nicht gebraucht.
2. **Referenzdaten:** Claude legt unabhängige Horizons-Werte als feste Testdaten in `tests/reference/` ab, jeweils mit UTC-Zeitpunkt, Beobachterort und Bildorientierung (bloßes Auge oder gespiegelt).
3. **Test B – Zeigemodus auf dem Handy:** über die GitHub-Pages-Adresse (HTTPS), mit echtem Standort, der nur im Browser bleibt. Erst prüfen, ob Chrome brauchbare absolute Orientierung liefert.
4. **Fehler trennen im Feld:** Jupiter mit einem zweiten bekannten Objekt vergleichen. Liegen beide um denselben Winkel daneben, ist das Handy falsch ausgerichtet. Liegt nur Jupiter daneben, stimmt die Rechnung nicht.
5. **Zweiter Stern (Testmodus, verpflichtend):** Die App schlägt nach Ort und Zeit einen hellen Stern vor (heller als etwa 1,5 mag, mindestens 20° über dem Horizont, 60 bis 90° vom ersten Ausrichtungsstern), mit Name und Pfeil. Bei Wolken oder Bäumen lässt er sich wechseln. Gibt es keinen guten Kandidaten, bleibt der Test offen. Nur messen, nicht nachjustieren; Restfehler in Grad, kopierbarer Testbericht. Der Testbericht nennt ab der zweiten erfolgreichen Sternerkennung je Aufnahme die Drehung seit der vorigen erfolgreichen Erkennung laut Sternen und laut Kreisel mit Winkel und vorzeichenbehafteter Achse im Bildsystem (rechts, oben, zum Betrachter), den Winkel zwischen den Achsen, das Verhältnis der Drehwinkel und den Fehler der Bildmitte. Der Kreiseltest im Testmodus misst eine Drehung um die Senkrechte mit je einer Sekunde Ruhe am Anfang und Ende und protokolliert rohes relatives Alpha, App-Drehung, Restwinkel und Achse, soweit verfügbar den Kompassvergleich sowie den Bildschirmwinkel im Sitzungsbericht. Im Testmodus lassen sich ein Gradnetz in 10°-Schritten und eine nach einer Sekunde Ruhe gesetzte weltfeste Marke auf Karte und Kamerabild einblenden, um beim Schwenken den Winkel zur Bildmitte und einen möglichen Versatz zu prüfen. Zu jeder Sternerkennung nennt der Testbericht Alter, Anzahl neuer Werte und größte Abweichung vom Start für beide Lagequellen, Anzahl und Übernahmezeiten der verwendeten Videobilder, soweit verfügbar die Zahl verschiedener Bilder sowie bis zur nächsten Aufnahme oder maximal 60 Sekunden den ersten relativen Folgewert mit Zeitabstand, Drehfehler und Abweichung der Bildmitte gegenüber dem Aufnahmemittel. Im Testmodus speichert die App Kartenfotos nach einer Sekunde mit ihrer Berichtszeile lokal in IndexedDB, hält den löschbaren Bericht samt Ereignisprotokoll über Neustarts vor, exportiert auf Wunsch alle Bilder und den Bericht gemeinsam als eine ZIP-Datei und stellt nach Pausen die gewählten Bedieneinstellungen einschließlich Kamera wieder her, wobei die Lage neu bestimmt werden muss.
6. **Mondstellungen, Zeitpunkt A:** deutlich asymmetrische Konstellation, z. B. Kallisto weit auf einer Seite, die anderen drei auf der anderen. Eine Links-Rechts-Spiegelung fällt sofort auf.
7. **Mondstellungen, Zeitpunkt B:** kurz vor und einige Stunden nach einem Io-Durchgang vor Jupiter. Io wechselt die Seite; geprüft wird auch die Bewegungsrichtung.
8. **Abnahme Nachtmodus:** Nachtmodus an, Vollbild, Jupiter antippen, Doppeltipp, zurück zum Himmel – durchgehend ohne weißen Blitz, Uhrzeit unverändert.

Die Koordinaten der Sternwarte Bochum übernimmt Claude aus einer öffentlichen Quelle und dokumentiert sie mit Quellenangabe in `tests/reference/`.

## Erste Schritte und offene Punkte

Erste Schritte für Claude in der neuen Session:

- [ ] Öffentliches Repository `zappelmann-sketch/sternkompass` mit dem Aufbau oben anlegen, `docs/.nojekyll`, `README.md`, `CONTRIBUTING.md`, ersten Commit pushen
- [ ] GitHub Pages aus `main`, Ordner `docs/`, aktivieren und die HTTPS-Adresse in README und PROGRESS.md eintragen
- [ ] Diese Spezifikation als `konzept/spezifikation.md` ablegen
- [ ] `PROGRESS.md` mit dem Gerüst oben anlegen und `tests/reference/` für Claude eintragen
- [ ] Der Projektleitung bestätigen, dass Repo und Pages stehen und Codex starten kann
- [ ] Referenzort und Testzeitpunkte A und B aus Horizons ermitteln, Sollwerte ablegen
- [ ] Sobald Codex erste Dateien einträgt: lesend prüfen, Befunde in PROGRESS.md

Offene Punkte, die die Projektleitung entscheidet:

- Lizenz des Repositorys
- Wahl der WebGL-Bibliothek (three.js oder eigene Lösung), festgelegt im Codex-Prompt
- Ob später eine eigene Domain bei einem eigenen Hoster dazukommt
- Eigene Ideen der Projektleitung, die noch in das Gesamtkonzept einfließen
