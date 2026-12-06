# Performance-Plan

Stand: 29.11.2026. Ein Plan, die App schneller zu machen, in Arbeitspaketen (P0–P8) wie die
[ROADMAP](ROADMAP.md): jedes einzeln umsetzbar, mit Messwert vorher und Ziel nachher.
Gedacht für eine neue Sitzung, die ihn Schritt für Schritt umsetzt.

## Ausgangslage (gemessen)

Gemessen auf einer Kopie der echten Datenbank (3.019 Karten, 3.185 Drucke, 4.218 Kopien;
Katalog 39.412 Karten und 120.187 Drucke; Datei 224 MB), Backend wie im Alltag, Frontend
als **Produktions-Build** (`next build` + `next start`).

| Was | Messwert |
|---|---|
| `GET /collection` | **650 ms, 7,6 MB**; davon 4,8 MB `filter_data` (2,2 MB Karten, 2,6 MB Drucke) |
| … davon | ORM-Abfrage samt JSON-Parsen 360–430 ms, Validierung gegen das Antwortmodell 110 ms, JSON 45 ms |
| Alle anderen Endpunkte | unter 100 ms (`/cards/resolve` für 100 Zeilen 73 ms, `/copies` 91 ms) |
| Übersicht `/`, erster Aufruf | 3,7 s bis bereit; erste Antwort nach 600 ms (das Laden der Sammlung) |
| Übersicht `/`, zweiter Aufruf | 1,6 s |
| Jede Seite | 1,2–1,4 MB HTML, weil die ganze Sammlung eingebettet ist |
| `/collection` | **4,1–4,6 s** bis bereit, **77.000 DOM-Knoten** (alle 3.185 Kacheln auf einmal) |
| Nach 6 Seitenwechseln | 158.000 DOM-Knoten, 153 MB JS-Heap: verborgene Seiten bleiben samt eigener Kopie der Sammlung erhalten (`cacheComponents`/Activity) |
| Eine Kopie „For trade“ markieren | **2,0 s** bis zur Anzeige (Änderung + ganze Sammlung neu laden + alles neu zeichnen) |
| Suche im Raster tippen | 1. Zeichen 0,5 s; Suchfeld leeren 1,7 s |
| Alltag: `run_server.ps1` | startet **`next dev`**: jede Route wird beim ersten Aufruf übersetzt (früher 3–4 s beobachtet), React läuft im langsameren Entwicklungsmodus. Nicht gemessen, da parallel zu deinem Dev-Server kein zweiter laufen kann |

Größte Hebel, in dieser Reihenfolge: Produktionsmodus im Alltag (P1), eine schlankere und
schnellere Sammlung im Backend (P2), keine Komplett-Neuladungen nach Änderungen (P4), ein
Raster, das nur zeichnet, was sichtbar ist (P5).

## Regeln für die Umsetzung

- Nie gegen die echte `backend/collection.db` messen oder testen, immer gegen eine Kopie.
- Messen gegen den Produktions-Build. Läuft dein `next dev` auf Port 3000, das Test-Frontend
  mit `next build` und `next start -p 3001` gegen ein Test-Backend auf Port 8001 starten
  (`VEXING_BAUBLE_DATABASE` auf die Kopie).
- Jedes Paket: Messwert vorher, Änderung, Messwert nachher, Tests grün (`npm test`),
  Verhalten unverändert; ein Commit je Paket, die Zahlen in die Commit-Nachricht.
- Die Zahlen nach jedem Paket in die Tabelle unten („Fortschritt“) eintragen.

## Messen (seit P0)

In einer eigenen Konsole die Messumgebung starten; sie kopiert die echte Datenbank (einmal,
danach wird die Kopie weiterverwendet, `--fresh` kopiert neu), baut das Frontend und startet
Backend (8001, ohne Katalog-Abgleich) und Produktions-Frontend (3001):

```powershell
node scripts/perf/serve.mjs            # --no-build: letzten Build starten, --dev: next dev
```

Sie baut nicht, solange ein Produktions-Frontend dieses Ordners läuft (`.\run_server.ps1`
ohne `-Dev`): Beide nutzen `.next`, der Build würde es kaputt machen. Dann erst dieses
beenden, oder mit `--no-build` den letzten Build starten.

In einer zweiten Konsole, **zuerst das Frontend** (die ersten Seitenaufrufe nach dem Start
zählen als „erster Aufruf“), danach das Backend:

```powershell
node scripts/perf/frontend.mjs         # --json datei.json schreibt die Rohwerte
backend\.venv\Scripts\python scripts\perf\backend.py
```

Beide ändern die Datenbank („For trade“ hin und zurück) und laufen deshalb nur gegen die
Messumgebung; gegen andere Adressen (`--base`, etwa den Pi) nur mit `--read-only`.

Beenden mit Strg+C in der ersten Konsole, oder `scripts\perf\stop.ps1` (beendet nur
Prozesse dieses Ordners auf 8001 und 3001). Für eine neue
Messung die Messumgebung neu starten. Die Werte schwanken zwischen zwei Läufen um etwa
±15 %; bei knappen Ergebnissen zweimal messen.

Wie gemessen wird: „Bereit“ ist der Zeitpunkt, ab dem die Seite gezeigt wird und der
Haupt-Thread eine Sekunde lang ohne lange Aufgabe (> 50 ms) war, ab Beginn der Navigation.
DOM-Knoten und JS-Heap nach einer Speicherbereinigung (Chrome-DevTools-Protokoll,
Textknoten und verborgene Seiten zählen mit). HTML-Größe übertragen (komprimiert), in
Klammern entpackt. „For trade“ und die Suche: vom Klick bzw. Tastendruck bis zum
gezeichneten Bild mit der Änderung. Die Suche tippt „d“, dann „ragon“, und leert dann.

## Übersicht

| AP | Arbeitspaket | Größe | Erwarteter Gewinn | Stand |
|---|---|---|---|---|
| P0 | Messbasis | S | Vergleichbare Zahlen für alle weiteren Pakete | ✓ |
| P1 | Produktionsmodus im Alltag | S | Kein Übersetzen beim Seitenaufruf, schnelleres Zeichnen | ✓ |
| P2 | Sammlung schlanker und schneller laden | M | `/collection` von 650 ms auf < 150 ms, von 7,6 MB auf < 3 MB | ✓ (6,0 MB) |
| P3 | Seitenwechsel ohne erneutes Laden | M | Seitenwechsel ohne 650 ms Wartezeit und ohne 7,6 MB | ✓ (Wiederbesuche) |
| P4 | Änderungen ohne Komplett-Neuladen | M | Markieren, Bearbeiten, Verschieben von 2 s auf < 0,3 s | ✓ (mit P5: 0,1 s) |
| P5 | Raster zeichnet nur, was sichtbar ist | M | `/collection` von 4 s auf < 1,5 s, Tippen < 100 ms | ✓ |
| P6 | SQLite: WAL und fehlender Index | S | Kein Blockieren beim Katalog-Abgleich | ✓ |
| P7 | Katalog-Abgleich günstiger | M | Abgleich deutlich kürzer, App bleibt währenddessen flüssig | ✓ (ohne Änderung 15 statt 40 s, Schreiben −40 %) |
| P8 | Feinschliff | S–M | Weniger Neuzeichnen, weniger Speicher | |

## P0 Messbasis · S

- Zwei Skripte nach `scripts/perf/`:
  - `backend.py`: misst die Lesezugriffe (`/collection`, `/locations`, `/decks/needs`,
    `/copies`, `/prices/*`, `/alerts`, `/scryfall/search`, `/cards/resolve` mit 100 Zeilen,
    `/proxies/*`), jeweils die beste von drei Messungen, mit Größe der Antwort.
  - `frontend.mjs` (puppeteer-core als devDependency, Chrome-Pfad per Umgebungsvariable):
    lädt `/`, `/collection`, `/trade`, `/print` und misst „bereit“, erste Antwort,
    HTML-Größe, DOM-Knoten und JS-Heap; dazu die Dauer von „For trade“ im Karten-Dialog bis
    zur Anzeige und das Tippen in der Suche des Rasters.
- **Fertig, wenn** beide Skripte die Tabelle oben auf einer Kopie reproduzieren.

## P1 Produktionsmodus im Alltag · S

- `run_server.ps1` startet heute `next dev`. Für den Alltag `next start`; vorher `next build`,
  aber nur, wenn sich seit dem letzten Build etwas geändert hat (`.next/BUILD_ID` älter als
  Dateien in `app/`, `types/`, `next.config.ts`, `package-lock.json`).
- Schalter `-Dev` für die Entwicklung (dann wie heute `next dev`, mit Agent-Feedback).
- Das Backend weiter mit `fastapi run` (kein `--reload`).
- **Fertig, wenn** `.\run_server.ps1` ohne Schalter die App ohne Übersetzungspausen
  startet, `-Dev` wie bisher funktioniert und ein geänderter Quelltext vor dem Start einen
  neuen Build auslöst.
- **Ergebnis (02.12.):** umgesetzt; gebaut wird, wenn eine Datei in `app/`, `types/`,
  `public/`, `next.config.ts`, `package-lock.json` oder `tsconfig.json` neuer ist als der
  letzte Build (Tests ausgenommen); seit dem Review (unten) über einen Fingerabdruck.
  Gemessen mit `serve.mjs --dev` gegen den Build:

  | Messwert | `next dev` (bisher) | `next start` (jetzt) |
  |---|---|---|
  | `/` bereit, erster Aufruf | 4,6 s | 2,1 s |
  | `/collection` bereit | 6,7–14,6 s | 4,4–5,1 s |
  | „For trade“ bis sichtbar | 8,7 s | 2,1 s |
  | Suche: Zeichen / Leeren | 1,05 s / 3,84 s | 0,44 s / 1,41 s |
  | Seitenwechsel zu `/collection` | 9,9 s | 3,0–4,0 s |
  | JS-Heap nach 6 Seitenwechseln | 148 MB | 109 MB |

## P2 Sammlung schlanker und schneller laden · M

Ein Problem, zwei Seiten: Das Frontend lädt die Sammlung bei jedem Seitenaufruf und nach
jeder Änderung, und jedes Mal kostet das 650 ms und 7,6 MB.

- **Nur gebrauchte Felder von `filter_data`:** Das Frontend nutzt sie für Filter und die
  Scryfall-Syntax-Suche (`app/card-filters.ts`, `app/scryfall-search.ts`, dazu
  `collection-manager.tsx` für `finishes`, `deck-list-dialog.tsx` für `set_name`). Beim
  Umsetzen die tatsächlich gelesenen Schlüssel sammeln und `/collection` nur diese senden
  (Ausnahmeliste im Backend, kommentiert mit den Fundstellen). Große Kandidaten zum
  Weglassen: `prices` (doppelt zu den Preisspalten), `flavor_text`, `artist_ids`,
  `illustration_id`, `promo_types`, `games`, Karten-`oracle_text` in `card_faces`, sofern
  die Suche sie nicht braucht.
- **Schneller aufbauen:** Statt ORM-Objekten (Card, Printing, OwnedCopy je Zeile) nur die
  nötigen Spalten abfragen (`select(Card.id, Card.name, …)`) und die Antwort direkt als
  JSON liefern, ohne Validierung gegen `response_model` (die bleibt im Test).
- **Zwischenspeicher im Backend:** Die fertige Antwort im Speicher halten und verwerfen,
  sobald sich Kopien, Orte oder der Katalog ändern (ein Zähler, den jede schreibende Route
  und der Katalog-Abgleich hochsetzt).
- Tests: Filter und Scryfall-Suche liefern auf denselben Daten dieselben Treffer wie vorher
  (Vergleichstest mit vollem und schlankem `filter_data`).
- **Fertig, wenn** `/collection` unter 150 ms (kalt) bzw. 10 ms (zwischengespeichert)
  braucht, unter 3 MB groß ist und alle Filter und Suchen unverändert arbeiten.
- **Ergebnis (02.12.):** Zeit erreicht, Größe nicht ganz.
  - `backend/collection_data.py` baut die Antwort aus zwei Abfragen (die Kopien sortiert
    in schmalen Zeilen, die Drucke samt Karten je einmal) und schreibt das JSON selbst; die
    Antwort ist bytegleich mit der alten (auf der echten Datenkopie verglichen). Das
    verschlankte `filter_data` wird je gespeichertem Text gemerkt, weil es sich nur mit dem
    Katalog-Abgleich ändert. Die Datenbank wird per Memory-Mapping gelesen
    (`database.py`): Die eigenen Karten liegen verstreut in der 220-MB-Datei, und SQLites
    2-MB-Cache las sie bei jeder Abfrage neu (95 statt 26 ms).
  - Zwischenspeicher: `database.data_version()` zählt jede Verbindung, die geschrieben hat,
    wenn sie in den Pool zurückgeht (dann ist ihr Commit lesbar). So gilt er für alle
    Routen und den Katalog-Abgleich, ohne dass eine Route daran denken muss.
  - `filter_data` verlustfrei verschlankt: `false`-Flags weg (Scryfall hat sie immer, fehlt
    = false), Legalitäten nach Status gruppiert (`{"legal": ["commander", …]}`; nur
    `not_legal` wegzulassen hätte „Explorer: Not legal“ geändert, denn Scryfall kennt
    Explorer nicht), Kopien der Spalten `set_code`, `set_name`, `rarity`,
    `collector_number` weg (auf allen 120.187 Drucken identisch), `artist_ids` (ungelesen)
    weg, von `prices` nur `usd`, `eur`, `eur_foil`, `eur_etched`. Filter und Suche lesen
    Set-Name und Seltenheit nun aus dem Druck.
  - Tests: `backend/tests/test_collection_data.py` (Form wie `CardCollectionRead`,
    Reihenfolge, Zwischenspeicher verfällt nach Änderungen über die API und über eigene
    Sitzungen) und `app/collection-data.test.ts`: 51 echte Katalogkarten mit Sonderfällen,
    alle Filterfelder mit allen Werten und Operatoren, alle Format/Legalitäts-Paare, die
    Auswahllisten und rund 120 Suchen finden auf schlankem und vollem `filter_data`
    dasselbe. Einmalig zusätzlich: alter Code auf vollen Daten gegen neuen auf schlanken
    (5.458 Regeln, 117 Suchen, 31.846 Treffer) – gleich.
  - Gemessen: `/collection` aus dem Speicher 5–6 ms, nach einer Änderung 146 ms, erster
    Aufbau nach dem Start ~300 ms; 6,0 MB statt 7,8 MB. **Unter 3 MB** geht so nicht: Schon
    die Felder außerhalb von `filter_data` sind inzwischen 3,15 MB (Kopien mit
    `home_location_id`, `for_trade`, Preise mit zehn Nachkommastellen). Dafür müsste sich
    die Form der Antwort ändern (z. B. leere Felder weglassen); erst angehen, falls die
    späteren Messungen es nahelegen.
  - Im Frontend: `/`, `/trade`, `/print` bereit nach 0,7 s statt 1,4 s (wiederholter
    Aufruf), „For trade“ 1,27 s statt 2,1 s, Seitenwechsel 0,6–0,75 s statt 1,0–1,3 s,
    zu `/collection` 2,6 s statt 3,0–4,0 s.

## P3 Seitenwechsel ohne erneutes Laden · M

- Heute lädt jede Seite (`collection-workspace.tsx`) die ganze Sammlung im Server, bettet
  sie ins HTML ein, und jede Seite hält eine eigene Kopie. Wird eine verborgene Seite wieder
  gezeigt, lädt sie alles neu (Kommentar in `collection-manager.tsx`, „With
  cacheComponents …“).
- Backend: `GET /collection/version`, eine billige Kennung des Datenstands (Zähler aus P2).
- Frontend: Wird eine Seite wieder gezeigt, erst die Kennung fragen und nur bei Änderung neu
  laden.
- Größerer Schritt, wenn die Zahlen es danach noch rechtfertigen: Sammlung und Orte einmal
  in einem gemeinsamen Datenspeicher im Layout halten (React-Context), den alle Seiten
  teilen, statt sie je Seite in `CollectionManager` zu laden. Das senkt auch den Speicher
  (158.000 Knoten, 153 MB nach sechs Seitenwechseln).
- **Fertig, wenn** ein Wechsel zwischen zwei schon besuchten Seiten ohne Aufruf von
  `/collection` auskommt, solange sich nichts geändert hat.
- **Ergebnis (02.12.):** erreicht, mit dem kleinen Schritt.
  - Befund: Die verborgenen Seiten wurden gar nicht wieder angezeigt. Der Router holte
    bei jedem Wechsel, auch zu einer schon besuchten Seite, die Seite neu vom Server – mit
    der ganzen Sammlung (6 MB entpackt, 1 MB übertragen), weil Next 16 dynamische Seiten
    nicht im Router-Cache hält (`staleTimes.dynamic` ist 0).
  - Jetzt: `experimental.staleTimes.dynamic: 3600` in `next.config.ts`. `/collection`
    liefert im Header `X-Collection-Version` den Datenstand, `GET /collection/version`
    den aktuellen (beides aus `database.data_version()` plus einer Kennung je
    Backend-Start). Jede Seite merkt sich den Stand ihrer Daten
    (`getCollectionSnapshot()`) und prüft ihn bei jedem Anzeigen; nur wenn er sich
    geändert hat, lädt sie Sammlung und Orte neu. Geprüft auch beim ersten Anzeigen, weil
    der Router-Cache eine Seite aus älteren Daten aufbauen kann. Von Hand geprüft: Eine
    Markierung auf `/collection` erscheint beim Wiederbesuch der Tauschseite.
  - Gemessen (Wiederbesuch, nichts geändert): `/` 0,54 → 0,23 s, `/trade` 0,73 → 0,29 s,
    `/collection` 2,33 → 1,95 s (das Einblenden der 77.000 Knoten, P5), jeweils 0 statt
    1 MB empfangen. JS-Heap nach 6 Seitenwechseln 104 → 96 MB.
  - Offen, der größere Schritt: Erstbesuche einer Seite laden die Sammlung weiter mit
    (1–3,5 MB empfangen), und jede besuchte Seite hält eine eigene Kopie. Eine gemeinsame
    Sammlung im Layout würde beides beheben; lohnt sich eher nach P4 und P5.

## P4 Änderungen ohne Komplett-Neuladen · M

- Nach einer Änderung lädt die App heute die ganze Sammlung neu (19 Stellen in
  `collection-manager.tsx`, dazu Deck-Seite, ManaBox-Import, Druck- und Tauschseite).
- Die schreibenden Routen geben die geänderten Kopien schon zurück (`PUT /copies/bulk`,
  `PUT /copies/{id}`, `POST /printings/{id}/copies`) oder lassen sich leicht erweitern
  (`POST /copies/sell`, Verleihen, Deck bauen und zerlegen: IDs und neue Orte zurückgeben).
- Im Frontend eine kleine Funktion, die die Sammlung mit den geänderten Kopien
  fortschreibt (rein, mit Tests), statt neu zu laden. Komplett neu laden bleibt für Import,
  Rückgängig und Katalog-Abgleich.
- **Fertig, wenn** „For trade“, Bearbeiten, Verschieben und Löschen einer Kopie unter
  300 ms sichtbar sind und ein Test belegt, dass das Fortschreiben dieselbe Sammlung ergibt
  wie ein Neuladen.
- **Ergebnis (02.12.):** Daten erreicht, Zeit noch nicht (wartet auf P5).
  - `app/collection-updates.ts`: `applyCopyChanges()` schreibt neue, geänderte und
    gelöschte Kopien in die Sammlung, in der Form von `GET /collection` (Kopien nach ID,
    leere Drucke und Karten fallen weg, Unverändertes bleibt dasselbe Objekt). Gehört eine
    Kopie zu einem Druck, den die Seite noch nicht hat, lädt sie neu. Ein Test vergleicht
    nach jedem von 300 zufälligen Schritten mit einem Neuladen.
  - Fortgeschrieben statt neu geladen: Hinzufügen (auch „Add another“), Bearbeiten,
    „For trade“, Löschen einer Kopie, Mehrfach-Bearbeiten (auch Verschieben),
    Mehrfach-Markieren und -Löschen. Die Routen ändern nur die angefragten Kopien (dazu
    Deck-Einträge, die nicht Teil der Sammlung sind); die Orte-Liste ändert sich dabei
    nicht. Weiter neu geladen: Import, Rückgängig, Orte, Decks, Verleihen, Druck- und
    Tauschseite, Katalog-Abgleich.
  - Gemessen: „For trade“ 1,12 → 0,67 s (zurück 1,03 → 0,82 s). Aufgeschlüsselt: Server
    ~20 ms, dafür zeichnet React alle 3.185 Kacheln zweimal neu, 264 ms für den
    „busy“-Zustand beim Klick und 364 ms für die neue Sammlung. Unter 300 ms kommt es erst
    mit memoisierten Kacheln bzw. einem Raster, das nur Sichtbares zeichnet (P5).
  - Nach einer Änderung lädt die Seite, wenn man sie verlässt und wieder öffnet, einmal
    neu: Ihr Datenstand bleibt der zuletzt geladene, weil die Schreib-Routen keinen neuen
    mitliefern (sicher, kostet einmal 1 MB).

## P5 Raster zeichnet nur, was sichtbar ist · M

- `/collection` zeichnet alle 3.185 Kacheln (77.000 DOM-Knoten). Bereit nach über 4 s,
  Leeren der Suche 1,7 s.
- Erster, kleiner Schritt: `content-visibility: auto` mit `contain-intrinsic-size` auf den
  Kacheln (spart Layout und Zeichnen, nicht aber Reacts Arbeit).
- Eigentlicher Schritt: Fenster-Technik (z. B. `@tanstack/react-virtual`) oder „weitere
  laden“ beim Scrollen (IntersectionObserver, je 120 Kacheln). Auswahl („Select all
  filtered“) und Tastaturbedienung müssen weiter über alle Treffer gehen.
- Kachel als eigene, memoisierte Komponente; Sucheingabe mit `useDeferredValue`, damit das
  Tippen nie auf das Raster wartet.
- **Fertig, wenn** `/collection` unter 1,5 s bereit ist, unter 10.000 DOM-Knoten hat und
  jedes Zeichen in der Suche unter 100 ms erscheint.
- **Entscheidung (02.12.):** Nachladen beim Scrollen statt Fenster-Technik: keine neue
  Abhängigkeit, das CSS-Raster bleibt; in Kauf genommen, dass weites Scrollen wieder viele
  Kacheln ins DOM bringt und Strg+F nur geladene Kacheln findet.
- **Ergebnis (02.12.):** erreicht, `/collection` beim ersten Aufruf knapp.
  - Die Kachel ist eine eigene, memoisierte Komponente (`CardTile`); Öffnen und Auswählen
    sind stabile Callbacks, die Auswahl ein Set. Das Raster zeichnet 120 Kacheln und je
    120 weitere, sobald man sich auf 1.500 px seinem Ende nähert (IntersectionObserver).
    Eine neue Suche, ein Filter oder eine Sortierung beginnt wieder bei 120 (auch zurück
    zur Liste vor einer Suche: sonst zeichnete sie alles zuvor Geladene auf einmal).
    Suchtext und Scryfall-Suche laufen über `useDeferredValue`. „Alle Treffer
    auswählen“, Trefferzahl und Auswahl gelten weiter für alle Treffer.
  - Von Hand geprüft: Scrollen lädt bis zur letzten der 3.185 Kacheln; Suchen und Leeren
    nach weitem Scrollen 174 ms.
  - Gemessen (drei Läufe): `/collection` bereit 1,31–1,77 s beim ersten, 0,99–1,41 s beim
    wiederholten Aufruf (vorher 3,8–4,0 s); 3.234 statt 77.173 DOM-Knoten, 12,6 statt
    56 MB JS-Heap. „For trade“ 0,10–0,15 s (P4-Ziel jetzt erreicht). Suche: Zeichen
    0,01 s, Treffer 0,08–0,13 s, Leeren 0,10–0,12 s. Seitenwechsel 0,4–0,65 s, Wiederbesuch
    von `/collection` 0,17 s. Nach sechs Seitenwechseln 3.600 Knoten und 53 MB.
  - Was beim ersten Aufruf bleibt, ist nicht mehr das Raster: `/` und `/trade` brauchen
    gleich lange. Jede Seite bettet die Sammlung ein (7 MB entpackt), die der Browser
    einlesen muss – der größere Schritt aus P3 (gemeinsame Sammlung im Layout).

## P6 SQLite: WAL und fehlender Index · S

- Journal-Modus ist „delete“: Während der Katalog-Abgleich schreibt, warten Lesezugriffe.
  WAL einschalten (`PRAGMA journal_mode=WAL`, dazu `synchronous=NORMAL`), beim Öffnen der
  Verbindung in `backend/database.py`. Prüfen, dass Backup (`VACUUM INTO`, Backup-API) und
  Migrationen damit funktionieren; die `-wal`/`-shm`-Dateien in `.gitignore`.
- `ownedcopy.printing_id` hat keinen Index (Abfrageplan: „SCAN ownedcopy“). Migration 9 mit
  `ix_ownedcopy_printing_id`; dabei prüfen, ob `deck_entry.card_id` einen braucht
  (`/decks/needs`, Konflikte).
- **Fertig, wenn** die App während eines Katalog-Abgleichs ohne Wartezeiten bedienbar ist
  und die Abfragepläne die Indizes nutzen.
- **Ergebnis (06.12.):** erreicht.
  - WAL gab es schon (`ab5b210`, für den Pi); die `-wal`/`-shm`-Dateien stehen jetzt in
    `.gitignore`.
  - Abfragepläne aller Lese-Endpunkte und eines Schreibzugriffs geprüft (SQL mitgeschnitten,
    `EXPLAIN QUERY PLAN`). Migration 9 legt `ix_ownedcopy_printing_id` an: Die Kopien
    eines Drucks (`GET /printings/{id}/copies`) und die eigenen Drucke einer Liste
    (`/cards/resolve`) durchsuchten jede Kopie, 0,16 → 0,01 ms bzw. 2,0 → 1,5 ms bei
    4.218 Kopien; es wächst mit der Sammlung. `deck_entry.card_id` braucht keinen: Es
    wird immer innerhalb eines Decks gesucht, und `deck_id` hat einen Index. Wo noch ganze
    Tabellen gelesen werden (`/collection`, `/copies`, Deck-Bedarf), wird jede Zeile
    gebraucht.
  - Gemessen während eines echten Abgleichs auf einer Kopie (PC, 120.283 Drucke, 62 s),
    Median / p95 / Maximum, vorher in Klammern: `GET /locations` 18 / 53 / 87 ms
    (21 / 27 / 28), Schreiben einer Markierung 31 / 185 / 192 ms (18 / 30 / 34),
    `GET /collection` 391 / 601 / 867 ms (21 ms aus dem Zwischenspeicher): Jeder
    geschriebene Stapel macht den Zwischenspeicher ungültig, die Sammlung wird also neu
    aufgebaut. Nichts wartet länger als eine Sekunde. Auf dem Pi nicht gemessen; dort
    dauert ein Stapel länger.

## P7 Katalog-Abgleich günstiger · M

- Bei jedem neuen Scryfall-Stand (etwa täglich, seit AP 6.1 auch alle 6 Stunden geprüft)
  lädt das Backend den ganzen Katalog und schreibt alle ~120.000 Drucke neu, auch wenn sich
  nur Preise geändert haben. Die Dauer ist noch nicht gemessen: zuerst messen (Download,
  Einlesen, Schreiben getrennt).
- Ideen, nach der Messung zu wählen: unveränderte Drucke überspringen (Prüfsumme der
  übernommenen Felder je Druck speichern); `filter_data` nur schreiben, wenn es sich
  geändert hat (heute wird es bei jedem Lauf neu zugewiesen und damit immer geschrieben);
  größere Transaktionen; der Namensindex (`card_names.name_index`) nur neu, wenn sich Namen
  geändert haben.
- **Fertig, wenn** ein Abgleich ohne inhaltliche Änderungen mindestens halb so lange dauert
  wie heute und die Preisaufzeichnung aus AP 6.1 unverändert funktioniert.
- **Gemessen (06.12., PC, 120.283 Drucke):** Ein Abgleich schreibt jetzt seine Dauer ins
  Protokoll des Backends („Catalog sync: … download, reading, writing, prices“). Eine
  Woche an Änderungen (Kopie vom 29.11., Datei vom 06.12.): 61 s, davon Download 11 s
  (81 MB), Einlesen 12 s, Schreiben 38 s. Ohne inhaltliche Änderung (dieselbe Datei noch
  einmal) trotzdem rund 40 s: Einlesen 9 s, Schreiben 19 s. Dabei wird nichts geschrieben
  (SQLAlchemy lässt gleiche Werte weg, anders als oben vermutet); die Zeit kostet das ORM:
  Drucke laden, ihr `filter_data` lesen, jedes Attribut über SQLModel setzen.
  Was sich in einer Woche ändert: Preise bei drei Vierteln der Drucke (ohne Preise nur 895
  von 120.194), `edhrec_rank` bei 82 % der Karten.
- **Stufe 1 (06.12.): unveränderte Zeilen überspringen.** Jeder Druck merkt sich die
  Prüfsumme seiner Zeile in Scryfalls Datei (`catalog_line_hash`, Migration 10). Eine Zeile
  mit bekannter Prüfsumme wird weder gelesen noch geschrieben; ist `FILTER_DATA_VERSION`
  oder `PRICE_DATA_VERSION` gestiegen, gelten die Prüfsummen nicht. Auf echten Daten
  geprüft: Die Woche an Änderungen ergibt Karte für Karte und Druck für Druck dieselbe
  Datenbank wie der alte Code. Ohne Änderung: **15 s statt 40 s** (Download 12 s, Einlesen
  3 s, Schreiben 0 s); Preise und Sammlungswert des Tages werden weiter aufgezeichnet. Ziel
  erreicht. Im Alltag hilft es nur, soweit sich Zeilen nicht ändern: Ändern sich täglich
  Preise und Ränge der meisten Drucke, bleibt das Schreiben teuer (Stufe 2).
- **Stufe 2 (06.12.): geänderte Zeilen schneller schreiben.** Profil eines Abgleichs mit
  Änderungen: ein Drittel der Zeit in Commits, rund 70 ms je Stapel. Grund war SQLites
  automatischer Checkpoint: Ab 4 MB Protokoll kopiert ein Commit es in die 220-MB-Datei,
  und jeder Stapel schreibt etwa so viel. Jetzt erst ab 40 MB (`wal_autocheckpoint=10000`
  in `database.py`); `synchronous` bleibt `FULL`, ein Commit wartet weiter auf die Platte
  (`NORMAL` hätte nur 2,7 s mehr gebracht, aber bei Stromausfall die letzten Änderungen
  gekostet). Dazu schreibt `_upsert_catalog_batch` mit SQLAlchemy Core statt ORM-Objekten,
  mit derselben Logik (neueste Druckversion je Karte, neue Karten in der Reihenfolge ihres
  ersten Auftretens). Das ORM profitiert vom Checkpoint-Abstand nicht, weil dort der
  Python-Aufwand überwiegt. Unter gleichen Bedingungen gemessen, Schreiben einer Woche an
  Änderungen: ORM 39,2 s (beide Abstände), Core 32,5 s bzw. **22,2 s** mit dem neuen
  Abstand. Ergebnis wieder Karte für Karte gleich dem alten Code. Die Maschine schwankt
  über die Zeit stark (dieselbe ORM-Messung einmal 31, einmal 39 s), daher nur
  direkt nacheinander gemessene Werte verglichen.
- Voller Abgleich über den Server (Woche an Änderungen, parallel gemessen): **59 s**, davon
  Schreiben 29 s statt 38 s. Bedienung währenddessen, Median / p95 / Maximum:
  Markieren 18 / 138 / 191 ms (vorher 31 / 185 / 192), `GET /collection` 279 / 416 /
  446 ms (391 / 601 / 867), `GET /locations` 16 / 44 / 212 ms (18 / 53 / 87).

## P8 Feinschliff · S–M

- `collection-manager.tsx` (knapp 5.000 Zeilen, ein einziger Client-Baustein) neu zeichnet
  bei jeder Zustandsänderung alles. Den React Compiler von Next 16 (`reactCompiler`)
  ausprobieren, sonst gezielt `memo` für Kacheln, Seitenmenü und Dialoge.
- Bilder: In Listen (Tauschliste, Preisalarme, Movers) die kleine Scryfall-Größe nutzen,
  wo die normale geladen wird.
- Druckseite: Vorschau-Seiten erst zeichnen, wenn sie in den sichtbaren Bereich kommen.
- **Fertig, wenn** sich die Messwerte aus P0 gegenüber dem Stand nach P5 nicht
  verschlechtern und der Speicher nach sechs Seitenwechseln deutlich unter 153 MB liegt.

## Nach dem Code-Review von P0–P5 (02.12.)

Acht Befunde, alle behoben:

- **Sammlung und Änderungen (P3/P4):** Änderungen an Kopien werden in die zuletzt gezeigte
  Sammlung geschrieben, nicht in die vom Zeitpunkt des Klicks; sonst konnte ein Neuladen,
  das während des Speicherns fertig wurde, wieder verschwinden. Umgekehrt lädt ein
  Neuladen noch einmal, wenn die Seite währenddessen etwas geändert hat
  (`loadUnlessOvertaken`). Jedes Neuladen holt Sammlung *und* Orte
  (`getCollectionState`), und der gemerkte Datenstand ist der ältere der beiden
  (`/locations` liefert ihn jetzt auch): Vorher konnte die Seite nach einem Neuladen
  nur der Sammlung eine Ortsänderung von einem anderen Gerät nie mehr nachladen.
- **Fehlerseite (`app/error.tsx`):** Der Router-Cache aus P3 hält auch eine Seite, die
  fehlschlug, weil das Backend gerade neu startete (geprüft: sie kam nach dem Neustart
  beim nächsten Besuch wieder). Die Fehlerseite holt sie mit „Try again“ neu.
- **Ein `.next` für alle:** `serve.mjs` und `run_server.ps1` bauen nicht, solange ein
  `next start` oder `next build` dieses Ordners läuft. Ein eigener Build-Ordner für die
  Messung (`distDir`) hätte bei jedem Mess-Build `tsconfig.json` und `next-env.d.ts`
  umgeschrieben.
- **Wann `run_server.ps1` baut:** Fingerabdruck der Build-Eingaben (Pfad, Größe,
  Änderungszeit; jetzt auch `package.json`, `.env*`) in `.next/build-inputs.txt`, statt
  „neuer als `BUILD_ID`“: Gelöschte oder umbenannte Dateien lösen jetzt auch einen Build
  aus. Der erste Start danach baut einmal.
- **Memory-Mapping nur auf 64 Bit:** Jede der bis zu 15 Verbindungen mappt die ganze
  Datei; ein 32-Bit-Python liest wie vor P2. Für den Pi ist Raspberry Pi OS 64-Bit
  vorgesehen, dort ändert sich nichts.
- **Messskripte:** `backend.py` hat `--read-only`; beide Skripte ändern nur die
  Messumgebung, und `backend.py` nimmt die Markierung auch bei Abbruch zurück.
  `stop.ps1` beendet nur Prozesse dieses Ordners.

## Fortschritt

„P0“ sind die Werte der Messskripte vom 02.12.2026 auf derselben Datenbank (inzwischen nach
Phase 7 neu aufgebaut: ein Deck, keine Lagerorte, daher weniger Knoten nach den
Seitenwechseln als am 29.11.). Spätere Pakete messen gegen diese Spalte.

| Messwert | Ausgangslage | P0 | Ziel | Erreicht |
|---|---|---|---|---|
| `GET /collection` | 650 ms, 7,6 MB | 612–726 ms, 7,8 MB | < 150 ms, < 3 MB | P2: 146 ms nach Änderung, 5 ms gespeichert, 6,0 MB |
| `/` bereit (erster Aufruf) | 3,7 s | 2,1 s | < 1,5 s | P2: 1,74 s (wiederholt 0,69 s) |
| `/collection` bereit | 4,1–4,6 s | 4,4–5,1 s | < 1,5 s | P2: 3,8–4,0 s; P5: 1,3–1,8 s (wiederholt 1,0–1,4 s) |
| DOM-Knoten `/collection` | 77.000 | 77.173 | < 10.000 | P5: 3.234 |
| „For trade“ bis sichtbar | 2,0 s | 1,8–2,1 s | < 0,3 s | P2: 1,1–1,3 s; P4: 0,67 s; P5: 0,10–0,15 s |
| Suche: Zeichen / Leeren | 0,5 s / 1,7 s | 0,44 s / 1,41 s | < 0,1 s / < 0,3 s | P2: 0,28 s / 1,43 s; P5: 0,01 s / 0,11 s |
| Seitenwechsel zu `/collection` | – | 3,0–4,0 s | | P2: 2,6 s; P3: Wiederbesuch 1,95 s ohne Laden; P5: 0,55–0,65 s, Wiederbesuch 0,17 s |
| JS-Heap nach 6 Seitenwechseln | 153 MB | 109 MB (63.773 Knoten) | < 80 MB | P2: 104 MB; P3: 96 MB; P5: 53 MB (3.600 Knoten) |
