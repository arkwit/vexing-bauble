# Roadmap: Lagerorte, Decks und mehr

Stand: 26.11.2026, Phase 7 ergänzt am 01.12.2026. Dieser Plan teilt die nächsten
Ausbaustufen von Vexing Bauble in Arbeitspakete (AP) auf. Jedes Paket lässt sich einzeln
umsetzen, testen und committen.

## Leitprinzipien

1. **Jede Kopie ist physisch an genau einem Ort:** in einem Lagerort (Binder, Box), in
   einem Deck, verliehen – oder noch ohne Ort. Nie an zwei Orten gleichzeitig.
2. **Deckliste und Deckinhalt sind getrennt.** Die Deckliste beschreibt, was ins Deck
   gehört – auch Karten, die du nicht besitzt. Welche Kopie tatsächlich drinsteckt, ist
   eine zweite Frage.
3. **Eine Karte darf in beliebig vielen Decklisten stehen.** Physisch steckt jede Kopie
   aber nur in einem Deck. Wer ein Deck baut, bekommt eine Entnahmeliste: was aus welchem
   Lagerort oder welchem anderen Deck geholt werden muss oder bestellt/gedruckt werden muss. 
4. **„Aktiv“ heißt „gebaut“:** Die Karten der Deckliste stecken im Deck. Mehrere Decks
   können gleichzeitig gebaut sein, solange sie sich keine Kopien teilen.
5. **Keine Massenänderung ohne Vorschau und ohne Rückgängig.**
6. **Standardländer sind immer vorhanden.** Die meisten Basics sind nicht eingescannt,
   nur einzelne teure Drucke, um ihren Preis zu verfolgen. Deshalb gilt ein Standardland
   in einer Deckliste nie als fehlend und nie als Konflikt. Es landet auch nie auf einer
   Kauf- oder Druckliste. Eingescannte Basics lassen sich trotzdem ins Deck buchen.

## Übersicht

Größen: **S** = ein abgeschlossener kleiner Schritt · **M** = mehrere Teilschritte ·
**L** = sollte in mehrere Commits/Teilschritte zerlegt werden.

| AP | Arbeitspaket | Größe | Voraussetzung | Stand |
|---|---|---|---|---|
| **0** | **Fundament** | | | |
| 0.1 | Projektstand in Git sichern | S | – | ✓ |
| 0.2 | Versionierte Migrationen + automatisches Backup | M | 0.1 | ✓ |
| 0.3 | Testgrundlage (Backend + Frontend-Logik) | S | 0.1 | ✓ |
| 0.4 | Wiederverwendbare UI-Bausteine | M | 0.1 | ✓ |
| **1** | **Sammlung sauber halten** | | | |
| 1.1 | ManaBox-Import ohne Duplikate | M | 0.3 | ✓ |
| 1.2 | Export und Backup per Knopf | S | 0.2 | ✓ |
| 1.3 | Verlauf und Rückgängig | M | 0.2 | ✓ |
| **2** | **Lagerorte und Decks** | | | |
| 2.1 | Binder werden Lagerorte | S | 0.4 | ✓ |
| 2.2 | Datenmodell für Decks | L | 0.2, 2.1 | ✓ |
| 2.3 | Deck-Seiten und Umwandlung | M | 2.2 | ✓ |
| 2.4 | Verleihen | S | 2.2 | ✓ |
| **3** | **Deckbuilding (Vorbild Archidekt)** | | | |
| 3.1 | Deck-Editor | L | 2.3, 0.4 | ✓ |
| 3.2 | Kategorien und Ansichten | M–L | 3.1 | ✓ |
| 3.3 | Statistiken und Formatprüfung | M | 3.1 | ✓ |
| **4** | **Decks physisch nutzen** | | | |
| 4.1 | Deck bauen (Entnahmeliste) | M–L | 3.1, 1.3 | ✓ |
| 4.2 | Deck zerlegen (Rückräumliste) | S–M | 4.1 | ✓ |
| 4.3 | Deck-Status und Konfliktübersicht | M | 4.1 | ✓ |
| **5** | **Proxies drucken** | | | |
| 5.1 | Druckansicht | M | – (jederzeit vorziehbar) | ✓ |
| 5.2 | Druckaufträge aus der App | S–M | 5.1, 4.3 | ✓ |
| **6** | **Wert und Handel** | | | |
| 6.1 | Preisverlauf | M | 0.2 | ✓ |
| 6.2 | Preisalarme | S | 6.1 | ✓ |
| 6.3 | Tauschliste | M | 3.1 | ✓ |
| **7** | **Karten erfassen und korrigieren** | | | |
| 7.1 | Karten aus einer Liste hinzufügen | M | 1.3 | offen |
| 7.2 | Liste als neues Deck (Precon) | S–M | 7.1, 2.3 | offen |
| 7.3 | Inventur: einen Ort neu einscannen | L | 1.1, 0.2 | offen |
| 7.4 | Inventur-Übersicht und Abschluss | M | 7.3 | offen |
| 7.5 | Sprach-Durchsicht per Klick | M | 1.3 | offen |

## Zielbild Datenmodell

```text
location            (heute: binder)
  id, name, color, cover_printing_id
  kind              storage | deck | lent
  storage_type      Binder, Box, …            (nur storage)
  format, notes     (nur deck)
  borrower, lent_at (nur lent)

owned_copy
  …bestehende Felder…
  location_id       genau ein Ort oder leer   (heute: binder_id)
  home_location_id  Lagerort, in den die Kopie beim Zerlegen zurückgeht

deck_entry          Was gehört ins Deck? (auch Karten ohne eigene Kopie)
  id, deck_id → location, card_id → card, printing_id? (bevorzugter Druck), quantity

deck_category       Kategorien wie bei Archidekt
  id, deck_id, name, position, counts_in_deck, counts_in_price

deck_entry_category
  entry_id, category_id, is_primary

activity_log        Verlauf und Rückgängig
  id, created_at, action, payload (JSON mit den vorherigen Werten)

price_snapshot      Preisverlauf
  printing_id, date, eur, eur_foil, eur_etched
```

- Decklisten verweisen auf die **Karte** (Oracle-Identität), nicht auf Kopien. Jede
  Kopie dieser Karte im Deck erfüllt den Eintrag. Der bevorzugte Druck bestimmt das Bild
  und die Vorauswahl beim Bauen.
- Sideboard, Maybeboard und Commander sind **Kategorien mit Flags** („zählt zum Deck“,
  „zählt zum Preis“) – so macht es Archidekt, und es braucht kein eigenes Board-Feld.
- Weil der lokale Katalog alle Karten kennt, können Decklisten jede Karte enthalten,
  auch ohne eigene Kopie.
- **Standardland** = Karte mit dem Supertyp „Basic“ in der `type_line`. Die Typzeile ist
  bereits gespeichert, es braucht kein neues Feld.

---

## Phase 0 – Fundament

### AP 0.1 Projektstand in Git sichern · S
- Offene Änderungen thematisch committen: Code-Review, Backend-Fixes (Katalog-Sync,
  Import, Reversible Cards), Listen-Dialog, `run_server.ps1`.
- `.gitignore` um `__pycache__/` und `*.pyc` ergänzen.
- **Fertig, wenn** `git status` sauber ist.

### AP 0.2 Versionierte Migrationen + automatisches Backup · M
- Bisher ergänzte `database.py` nur fehlende Spalten. Für Umbenennungen, neue Tabellen und
  Datenübernahmen (AP 2.2) braucht es nummerierte Migrationen.
- Umgesetzt in `backend/migrations.py`: kleiner eigener Runner statt Alembic. Die Version
  steht in SQLites `PRAGMA user_version`. Jede Migration ist reines SQL und läuft in einer
  eigenen Transaktion, die bei einem Fehler komplett zurückgerollt wird. Migration 1
  („Baseline“) friert das Schema von November 2026 ein.
- Vor jeder Migration automatisch ein Backup von `collection.db` nach `backend/backups/`
  (SQLite-Backup-API, die letzten 3 bleiben; jedes ist wegen des Katalogs ~230 MB groß).
- Ein Test prüft, dass eine frisch migrierte Datenbank genau den Modellen entspricht.
- **Fertig, wenn** eine bestehende Datenbank unverändert startet, ein Test eine alte
  Datenbank-Kopie migriert und vor der Migration eine Backup-Datei entsteht.

### AP 0.3 Testgrundlage · S
- Backend: gemeinsame Test-Fixture (FastAPI-TestClient, temporäre Datenbank,
  Katalog-Sync abgeschaltet).
- Frontend: reine Logik-Module wie `app/deck-list.ts` mit `node --test` testen. Node 24
  führt TypeScript direkt aus, es ist kein neues Paket nötig.
- Den Migrationstest reparieren, der unter Windows an einer gesperrten Temp-Datei scheitert.
- **Fertig, wenn** ein Befehl alle Tests ausführt und alle grün sind.

### AP 0.4 Wiederverwendbare UI-Bausteine · M
- `app/collection-manager.tsx` hat knapp 5.000 Zeilen. Neue Funktionen kommen in eigene
  Dateien.
- Herauslösen: Versionswähler (Kartenbild + Dropdown aus dem Listen-Dialog), Kartenkachel,
  Dialog-Rahmen, Kartensuche im lokalen Katalog.
- Umgesetzt in `app/components/`: `Modal` (alle 8 Dialoge), `CardImage`/`CardPlaceholder`,
  `VersionPicker` (Statusfarben über `data-tone`), `useCatalogSearch`, `useCardPrintings`
  und `CatalogStatusNotice` (Add-Dialog und Cover-Wähler). Die Abfrage des
  Katalog-Status bleibt in `collection-manager.tsx`, bis der Deck-Editor sie braucht.
- **Fertig, wenn** Listen-Dialog und „Add a card“ die gemeinsamen Bausteine nutzen, ohne
  sichtbare Änderung.

## Phase 1 – Sammlung sauber halten

### AP 1.1 ManaBox-Import ohne Duplikate · M
- Heute legt jeder Import alle Kopien neu an; ein zweiter Import verdoppelt die Sammlung.
- Neu: Abgleich pro Druck + Finish + Sprache + Zustand. Angelegt wird nur die Differenz
  zwischen Export und App.
- Vorschau mit drei Gruppen: „neu“, „schon vorhanden“, „in der App, aber nicht mehr im
  Export“ (nur anzeigen, optional löschen).
- Kaufpreis und -datum vorhandener Kopien bleiben unverändert.
- Umgesetzt: Abgleich im Frontend (`app/manabox-import.ts`) gegen die geladene Sammlung,
  Dialog in `app/manabox-import-dialog.tsx`. Werte werden beidseitig gleich normalisiert
  („de“ = „German“, „NM“ = „Near Mint“). Innerhalb einer Gruppe werden Export-Zeilen zuerst
  über Kaufdatum und -preis den App-Kopien zugeordnet, der Rest in Dateireihenfolge; so
  bekommt eine neue Kopie ihre eigenen Kaufdaten, und zum Löschen vorgeschlagen wird die
  Kopie, deren Kaufdaten aus dem Export verschwunden sind (sonst zuerst ohne Binder, dann
  die zuletzt hinzugefügte). Proxies werden abgeglichen, aber nie zum Löschen vorgeschlagen.
- Schutz vor veralteter Vorschau: Der Import schickt Anzahl und höchste ID der Kopien mit,
  gegen die geplant wurde; weicht die Sammlung ab (anderer Tab, verlorene Antwort eines
  erfolgreichen Imports), lehnt das Backend mit 409 ab, und die Vorschau lädt neu.
- **Fertig, wenn** derselbe Export zweimal importiert nichts ändert und ein Export mit drei
  zusätzlichen Karten genau drei Kopien anlegt.

### AP 1.2 Export und Backup per Knopf · S
- CSV-Export der Sammlung im ManaBox-Spaltenformat (lässt sich wieder importieren) und in
  einem Format für Moxfield; genaue Spalten beim Umsetzen gegen deren Import-Doku prüfen.
- Decklisten als Text exportieren (sobald es Decks gibt) – wandert mit dem Text-Export
  in AP 3.1.
- Knopf „Backup herunterladen“: konsistente Kopie der Datenbank.
- Umgesetzt: Knopf „Export“ neben dem Import, Dialog in `app/export-dialog.tsx`, CSV-Erzeugung
  in `app/collection-export.ts`. Die ManaBox-CSV hat exakt die Spalten eines echten
  ManaBox-Exports (Stand November 2026, inkl. „Proxy“ und „Added“); der Import liest die
  ManaBox-Spalte „Proxy“ jetzt mit. Die Moxfield-CSV folgt Moxfields eigenem Exportformat
  (Moxfields Hilfeseite war nicht abrufbar), Cardmarket-Zustände werden dabei eine Stufe
  herabgesetzt (EX → NM, GD → LP, LP → MP, PL → HP, PO → D).
- Backup: `GET /backup` schreibt per `VACUUM INTO` einen konsistenten Snapshot, packt ihn
  mit einer README zur Wiederherstellung als Zip (~45 MB statt ~230 MB) und räumt danach
  auf; `app/api/backup/route.ts` reicht ihn an den Browser durch.
- **Fertig, wenn** eine exportierte CSV sich wieder importieren lässt, ohne Duplikate
  (dank AP 1.1).

### AP 1.3 Verlauf und Rückgängig · M
- Tabelle `activity_log`: Zeitpunkt, Aktion, betroffene Kopien mit ihren vorherigen Werten.
- Protokolliert werden Bulk-Edit, Verschieben, Löschen, Import und später Deck bauen
  und zerlegen.
- Seite „Verlauf“ mit „Rückgängig“ für die letzten Aktionen.
- Bewusst vor Phase 4 eingeplant, weil dort viele Karten auf einmal umgebucht werden.
- Umgesetzt in `backend/activity.py`: Jede Änderung an Kopien (hinzufügen, bearbeiten,
  Bulk-Edit/Verschieben, löschen, Import) und das Löschen eines Binders schreibt in derselben
  Transaktion einen Eintrag mit, was „Rückgängig“ braucht (angelegte IDs, gelöschte Zeilen,
  vorher/nachher geänderter Felder, gelöschter Binder). Änderungen ohne Wirkung werden nicht
  protokolliert. Binder anlegen und umbenennen wird nicht protokolliert.
- Rückgängig geht Schritt für Schritt: Ein Eintrag lässt sich nur zurücknehmen, solange
  kein späterer, noch gültiger Eintrag dieselben Kopien geändert oder einen davon
  benötigten Binder gelöscht hat; die Seite nennt dann den Eintrag, der zuerst dran ist.
- Migration 2 legt `activitylog` an und baut `ownedcopy` und `binder` mit AUTOINCREMENT
  neu auf, damit IDs gelöschter Zeilen nie neu vergeben werden und „Rückgängig“ sie unter
  ihrer alten ID wiederherstellen kann.
- Seite „History“ (`/history`, `app/history-view.tsx`) mit den letzten 100 Einträgen und
  einer Bestätigung, die sagt, was das Rückgängigmachen tut.
- **Fertig, wenn** Bulk-Edit, Löschen und Import sich vollständig rückgängig machen lassen.

## Phase 2 – Lagerorte und Decks

### AP 2.1 Binder werden Lagerorte · S
- In der Oberfläche heißt „Binder“ künftig „Lagerort“. Jeder Lagerort hat einen Typ
  (Binder, Box, …) mit eigenem Symbol.
- Das Seitenmenü bekommt zwei Gruppen: „Lagerorte“ und „Decks“.
- **Fertig, wenn** kein „Binder“ mehr in der Oberfläche steht und bestehende Binder als
  Lagerorte vom Typ Binder erscheinen.
- Umgesetzt (Entscheidung vom 27.11.2026: auch im Code umbenennen): Die Oberfläche ist
  englisch, ein Lagerort heißt dort „Location“. Tabelle `binder` heißt jetzt `location`
  (mit `kind` = `storage` und `storage_type` = binder, box, deck_box oder other),
  `ownedcopy.binder_id` heißt `location_id`, die API `/locations`, die Seiten
  `/locations/{id}` (alte `/binders/…`-Links leiten weiter). Migration 3 benennt in place
  um und schreibt vorhandene Verlaufseinträge auf die neuen Namen um, damit sie
  rückgängig machbar bleiben. Symbole je Typ in `app/components/location-icon.tsx`.
  „Binder“ steht nur noch als Typname und in den Spalten des ManaBox-Formats.

### AP 2.2 Datenmodell für Decks · L
- Neue Ort-Art „Deck“. Eine Kopie hat genau einen Ort (`location_id`) und merkt sich
  ihren Heimat-Lagerort (`home_location_id`).
- Decklisten (`deck_entry`) und Kategorien (`deck_category`, `deck_entry_category`) wie im
  Zielbild.
- Migration: bestehende Binder werden Lagerorte, `binder_id` wird `location_id` – schon in
  AP 2.1 erledigt; hier kommen `home_location_id` und die Ort-Art „Deck“ dazu.
- API: Decks anlegen, ändern, löschen; Einträge und Kategorien bearbeiten; Kopien
  verschieben. Die Regel „ein Ort pro Kopie“ wird im Backend erzwungen.
- **Fertig, wenn** die Migration mit einer Kopie der echten Datenbank getestet ist und ein
  Test belegt, dass eine Kopie nie an zwei Orten sein kann.
- Umgesetzt: Migration 4 (Deck-Felder `format`/`notes`, `home_location_id`, Tabellen
  `deck_entry`, `deck_category`, `deck_entry_category`). Die Heimat-Regel steht in
  `backend/locations.py`: Eine Kopie, die aus einem Lagerort in ein Deck wandert, merkt sich
  diesen Lagerort; von Deck zu Deck bleibt er erhalten, zurück im Lagerort wird er gelöscht.
  Deck löschen schickt die Kopien heim (sonst „ohne Ort“) und nimmt die Deckliste mit; beides
  lässt sich in der History rückgängig machen, samt Deckliste. Einen Lagerort zu löschen
  löscht den Heimweg der Kopien in Decks.
- API in `backend/decks.py`: `GET /decks/{id}` (Liste, Kategorien, Kopien im Deck),
  Einträge anlegen (per Scryfall-ID, Oracle-ID oder Karten-ID; gleiche Karte im gleichen
  Druck erhöht die Anzahl), ändern, löschen; Kategorien anlegen, umbenennen, sortieren,
  löschen (die nächste Kategorie wird dann Hauptkategorie). Decks selbst über
  `/locations` mit `kind: "deck"`, Kopien verschieben über `PUT /copies/bulk`.
- Änderungen an Decklisten stehen (noch) nicht in der History; nur das Löschen eines Decks.

### AP 2.3 Deck-Seiten und Umwandlung · M
- Einfache Deck-Seite: Deckliste plus das, was physisch im Deck steckt.
- „Lagerort in Deck umwandeln“: Der Inhalt wird zur Deckliste, die Kopien bleiben, wo sie
  sind. Gedacht für Fälle wie das heutige „Sauron Deck“.
- Deck löschen: Kopien gehen zurück in ihren Heimat-Lagerort oder werden „ohne Ort“.
- Bulk-Edit und Verschieben bieten Lagerorte und Decks als Ziel an.
- Dashboard: Wert je Lagerort und je Deck.
- **Fertig, wenn** „Sauron Deck“ als Deck mit Deckliste erscheint und sein Wert im
  Dashboard unter „Decks“ steht.
- Umgesetzt: Die Deck-Seite (`/locations/{id}` eines Decks) zeigt über den Kopien im Deck
  die Deckliste nach Hauptkategorien (`app/deck-list-view.tsx`, Logik in
  `app/deck-view.ts`) mit „in der Liste / im Deck / fehlt“; Standardländer fehlen nie.
  „Turn into a deck…“ im Lagerort-Dialog (`app/convert-to-deck.tsx`,
  `POST /locations/{id}/convert-to-deck`) macht aus dem Inhalt eine Deckliste (ein Eintrag
  je Karte und Druck) und fragt, wohin die Karten beim Zerlegen gehen (Heimat-Lagerort oder
  „ohne Ort“); in der History rückgängig machbar. Decks lassen sich im Lagerort-Dialog als
  Typ „Deck“ anlegen; Bulk-Edit, Kopie-Dialog und Listen-Dialog zeigen Lagerorte und Decks
  getrennt. Das Dashboard listet Lagerorte und Decks getrennt mit Wert und Veränderung.

### AP 2.4 Verleihen · S
- Ort-Art „Verliehen“ mit Person und Datum. „Zurückgegeben“ bringt die Kopien zurück in
  ihren Heimat-Lagerort.
- Übersicht: was ist an wen verliehen, seit wann, mit welchem Wert.
- **Fertig, wenn** verliehene Karten in der Sammlung als „verliehen an …“ erkennbar sind.
- Umgesetzt: Migration 5 (`borrower`, `lent_at`). „Lend…“ in der Auswahlleiste
  (`app/lend-dialog.tsx`, `POST /loans`) verleiht die gewählten Kopien; ein offener Verleih
  an dieselbe Person nimmt sie auf, sonst entsteht „Lent to …“. Verliehene Kopien merken
  sich ihren Heimat-Lagerort wie im Deck. Auf der Seite des Verleihs bringt „Mark as
  returned“ (`app/loan-banner.tsx`, `POST /locations/{id}/return`) alle Kopien heim und
  beendet den Verleih; beides steht in der History. Kacheln zeigen „Lent to …“, jede Kopie
  ihren Ort bzw. „Lent to … since …“; Seitenmenü und Dashboard haben eine Gruppe
  „Lent out“ mit Wert und Datum.
- Nebenbei: Meldungen überleben jetzt den Seitenwechsel (z. B. „Created …“ nach dem Anlegen
  eines Lagerorts), über `sessionStorage`.

## Phase 3 – Deckbuilding (Vorbild Archidekt)

### AP 3.1 Deck-Editor · L
- Karten aus dem lokalen Katalog suchen und hinzufügen, auch ohne eigene Kopie.
- Anzahl ändern, Karten entfernen, Druckversion per Versionswähler wählen (alle Drucke aus
  dem Katalog, eigene zuerst).
- Listen-Import und -Export als Text. Der Import ersetzt den heutigen Dialog „Assign deck
  list“ und übernimmt Kategorien aus Archidekt-Exporten (`[Ramp]`), die der Parser heute
  noch verwirft.
- Besitzstatus je Karte: im Deck · in Lagerort X verfügbar · in Deck Y verbaut · nicht im
  Besitz · Standardland (immer verfügbar).
- **Fertig, wenn** sich ein 100-Karten-Commander-Deck per Import anlegen und im Editor
  bearbeiten lässt.
- Umgesetzt: Die Deck-Seite ist der Editor (`app/deck-list-view.tsx`). Karten kommen über die
  Katalogsuche dazu (`app/deck-card-search.tsx`; eigene Karten im Druck mit den meisten
  Kopien, Tokens und Art-Karten bleiben draußen), je Zeile gibt es Anzahl −/+, Entfernen
  (mit „Undo“) und die Druckwahl (`app/deck-printing-dialog.tsx`, eigene Drucke zuerst).
- Import (`app/deck-import-dialog.tsx`): Der Parser (`app/deck-list.ts`, `readDeckList`)
  übernimmt Archidekts Kategorien samt `{noDeck}`/`{noPrice}`/`{top}`, die Abschnitte von
  Moxfield und MTG Arena und MTGOs „SB:“. `POST /cards/resolve` (`backend/card_names.py`)
  findet die Karten im Katalog, auch nur über die Vorderseite oder ohne Akzente; fehlt ein
  gelisteter Druck, springt der eigene oder neueste ein. Vor dem Import zeigt eine Vorschau,
  was gefunden wurde, was nicht und wie viele Karten zum Deck zählen. `POST /decks/{id}/import`
  ergänzt die Liste oder ersetzt sie und steht in der History: Rückgängig stellt die Liste
  wieder her. Einzelne Änderungen im Editor stehen weiterhin nicht in der History.
- Export (`app/deck-export.ts`, `app/deck-export-dialog.tsx`): mit Drucken in Abschnitten
  (Moxfield, MTG Arena), im Archidekt-Format mit allen Kategorien, oder nur Kartennamen;
  kopieren oder als .txt laden. Alle drei Formate lassen sich wieder importieren.
- Besitzstatus je Zeile (`app/deck-view.ts`): im Deck · frei in Lagerort X oder ohne Ort ·
  in Deck Y · verliehen · nicht im Besitz · Standardland. Über der Liste steht, wie viele
  fehlende Karten frei, anderswo verbaut oder nicht im Besitz sind.
- Ein Eintrag ist eindeutig über Karte, Druck **und Hauptkategorie**: dieselbe Karte darf im
  Deck und im Sideboard stehen (vorher verschmolz ein Arena-Import beides zu einem Eintrag).
- Abweichung: Der Dialog „Assign deck list“ bleibt bis AP 4.1 und heißt jetzt „Assign copies
  from a list“, denn bis zur Entnahmeliste ist er der einzige Weg, Kopien nach einer Liste
  umzubuchen. Die Deckliste selbst importiert jetzt der Editor.

### AP 3.2 Kategorien und Ansichten · M–L
- Kategorien anlegen, umbenennen und sortieren. Jede Karte hat eine Hauptkategorie und
  beliebige Zusatzkategorien.
- Vorlagen je Format, z. B. Commander: Commander, Ramp, Draw, Removal, Board Wipes, Lands,
  Sideboard, Maybeboard.
- Ansichten: Spalten mit überlappenden Kartenstapeln (wie Archidekt), Liste, Text.
  Karten per Drag & Drop zwischen Kategorien verschieben.
- **Fertig, wenn** Kategorien und Reihenfolge nach dem Neuladen erhalten bleiben und
  Sideboard/Maybeboard nicht zur Kartenzahl zählen.
- Umgesetzt: Ansichten Stapel (Spalten je Hauptkategorie mit überlappenden Karten, der
  Rahmen zeigt den Besitzstatus), Liste und Text (`app/deck-groups.tsx`,
  `app/deck-list-view.tsx`); die Wahl merkt sich der Browser. Karten lassen sich in Stapel
  und Liste per Drag & Drop in eine andere Kategorie ziehen: Die Zielkategorie ersetzt die
  Hauptkategorie, Zusatzkategorien bleiben; nach „Uncategorized“ verliert die Karte alle.
- Karten-Dialog (`app/deck-entry-dialog.tsx`, Klick auf eine Karte): Druck, Anzahl,
  Haupt- und Zusatzkategorien, Entfernen; zugleich die Tastatur-Alternative zu Drag & Drop.
- Kategorien-Dialog (`app/deck-categories-dialog.tsx`): anlegen, umbenennen, mit ↑/↓
  sortieren, „zählt zum Deck/Preis“ setzen, löschen. Löschen steht in der History und lässt
  sich rückgängig machen; Einträge, die danach doppelt wären, werden zusammengeführt.
- Vorlagen (`app/deck-categories.ts`, `POST /decks/{id}/categories/batch`): Commander
  (Commander, Ramp, Draw, Removal, Board Wipes, Lands, Sideboard, Maybeboard) und
  60-Karten-Constructed (Creatures, Spells, Lands, Sideboard, Maybeboard), je nach Format
  angeboten; ein leeres Deck bietet „Start with the … categories“. Sideboard und
  Maybeboard zählen nicht zum Deck; im Constructed zählt das Sideboard zum Preis.
- Neue zählende Kategorien (auch aus einem Import) kommen vor Sideboard und Maybeboard,
  damit diese am Ende bleiben.

### AP 3.3 Statistiken und Formatprüfung · M
- Manakurve, Farbverteilung (Manasymbole und Länder), Typen, Gesamtpreis und Preis der
  fehlenden Karten.
- Formatprüfung: Kartenanzahl, Singleton (Standardländer ausgenommen), Farbidentität des
  Commanders, Legalität (die Daten liegen bereits im lokalen Katalog).
- Besitzquote, z. B. „87 % im Besitz, 13 Karten fehlen (≈ 42 €)“. Standardländer zählen
  immer als im Besitz und nie zum Preis der fehlenden Karten.
- **Fertig, wenn** ein Commander-Deck mit einer illegalen Karte und einer Karte außerhalb
  der Farbidentität beide Fehler anzeigt.
- Umgesetzt: Formatprüfung (`app/deck-format.ts`, angezeigt von `app/deck-check.tsx` unter
  den Kennzahlen der Deck-Seite) nach dem Format des Decks, auch „EDH“ oder „Pauper EDH“.
  Commander-Formate: genau 100 (bzw. 60) Karten, Singleton, Farbidentität der Karte(n) in
  der Kategorie „Commander“; Constructed: mindestens 60, höchstens 4 Kopien über Deck und
  Sideboard, Sideboard höchstens 15. Dazu Legalität aus dem Katalog (gebannt, nicht legal,
  restricted = 1). Ausnahmen nach Regeltext („any number of cards named …“, „up to seven“);
  Standardländer sind frei. Maybeboard u. Ä. wird nicht geprüft. Ohne bekanntes Format
  sagt die Seite, wie man eins setzt.
- Statistik als vierte Ansicht „Statistics“ (`app/deck-stats.ts`, `app/deck-stats-view.tsx`):
  Kacheln für Besitzquote, Preis des Fehlenden, Preis der Liste und durchschnittlichen
  Manawert; Manakurve, Farben (Anteil der Manasymbole in den Kosten neben dem Anteil des
  Manas, das die Länder erzeugen) und Typen. Werte stehen an den Balken, jedes Diagramm hat
  eine Tabelle für Screenreader; die zwei Reihenfarben sind gegen den dunklen Hintergrund
  auf Farbsehschwächen geprüft.
- Preis je Karte: bevorzugter Druck (nonfoil, sonst foil/etched), ohne Druck der günstigste
  der Karte. Über der Liste steht die Besitzquote, z. B. „97 % owned: 3 cards you do not
  own (≈ 111,50 €)“. Standardländer zählen immer als im Besitz und nie zum Preis des
  Fehlenden.

## Phase 4 – Decks physisch nutzen

### AP 4.1 Deck bauen (Entnahmeliste) · M–L
- Für jede fehlende Karte eine Kachel mit Versionswähler (Weiterentwicklung des heutigen
  Listen-Dialogs). Vorauswahl in dieser Reihenfolge:
  1. bevorzugter Druck aus einem Lagerort,
  2. anderer Druck aus einem Lagerort,
  3. aus einem anderen Deck – mit Warnung „Deck X wird dadurch unvollständig“,
  4. nicht im Besitz – weiter zu Proxy-Druck oder Kaufliste.
- Ausgabe gruppiert nach Fundort, zum Abhaken beim Heraussuchen.
- Standardländer bilden eine eigene Gruppe am Ende, z. B. „aus der Länderkiste: 12× Forest,
  10× Island“, ohne Warnung. Eine eingescannte Kopie wird nur vorausgewählt, wenn ihr Druck
  in der Deckliste als bevorzugter Druck steht und sie frei in einem Lagerort liegt.
- Bestätigen bucht die Orte um, merkt sich den Heimat-Lagerort und schreibt den Verlauf.
- Teilweises Bauen ist möglich, z. B. nur einzelne Karten holen.
- **Fertig, wenn** das Bauen eines Decks, das sich Karten mit einem gebauten Deck teilt,
  die Konflikte anzeigt und sich danach rückgängig machen lässt.
- Umgesetzt: „Build deck“ auf der Deck-Seite (`app/deck-build-dialog.tsx`, Logik in
  `app/deck-build.ts`). Schritt 1: je fehlender Kopie eine Kachel mit Versionswähler, in der
  Reihenfolge oben vorausgewählt (ohne Ort nach Lagerort; freie Proxies erst nach allen
  freien echten Kopien; aus anderen Decks zuerst die, die eine Kopie übrig haben). Wer Kopien eines anderen Decks nimmt, sieht schon hier, welche
  Karten diesem Deck dann fehlen. Schritt 2: Entnahmeliste nach Fundort zum Abhaken; nur
  Abgehaktes wird eingebucht (`POST /decks/{id}/build`, ein History-Eintrag). Die Hauptliste
  bekommt vor Sideboard u. Ä. Kopien, das Sideboard vor dem Maybeboard; das Maybeboard wird
  nicht gesammelt. Der Plan entsteht beim Öffnen und bleibt, auch wenn die Sammlung im
  Hintergrund neu lädt.
- Standardländer: vorausgewählt nur eine freie eingescannte Kopie des bevorzugten Drucks,
  der Rest steht unter „From your land box“. Verliehene Kopien werden nie geholt („Lent
  out: ask for them back“), der Rest ist „Not owned“ und lässt sich als Liste kopieren.
- Ob ein anderes Deck eine Kopie entbehren kann, sagt `GET /decks/needs` (was jede
  Deckliste je Karte verlangt).
- Proxies (Entscheidung): Liegt für einen Proxy im Deck eine echte Kopie frei, bietet die
  Entnahmeliste den Tausch an, nicht vorausgewählt (auch nicht über „Tick all“); der Proxy
  geht dann heim. Nimmt eine Kachel die echte Kopie später doch selbst, entfällt der Tausch.
- „Assign copies from a list“ bleibt vorerst, um Lagerorte nach einer Liste zu füllen;
  Decks baut man mit „Build deck“.

### AP 4.2 Deck zerlegen (Rückräumliste) · S–M
- Rückräumliste gruppiert nach Heimat-Lagerort. Für Kopien ohne Heimat wählst du das Ziel.
- Variante „Aufräumen“: nur Karten zurücklegen, die nicht mehr in der Deckliste stehen
  (nach einer Deckänderung).
- Nicht eingescannte Standardländer erscheinen nur als Hinweis („zurück in die
  Länderkiste: …“), da es für sie keine Kopien zum Umbuchen gibt.
- **Fertig, wenn** nach Bauen und Zerlegen jede Kopie wieder an ihrem ursprünglichen
  Lagerort ist.
- Umgesetzt: „Take apart“ auf der Deck-Seite (`app/deck-take-apart-dialog.tsx`, Logik in
  `app/deck-take-apart.ts`, `POST /decks/{id}/take-apart`). Wahl zwischen „ganz zerlegen“
  und „aufräumen“ (nur was die Liste nicht mehr braucht; dabei gehen Proxies und nicht
  bevorzugte Drucke zuerst, das Maybeboard zählt nicht als gebraucht). Rückräumliste nach
  Heimat-Lagerort zum Abhaken; nur Abgehaktes wird umgebucht, ein History-Eintrag. Kopien
  ohne Heimat (oder deren Heimat kein Lagerort mehr ist) bekommen je Posten oder für alle
  ein Ziel, sonst „ohne Ort“. Deck und Liste bleiben bestehen.
- Nicht eingescannte Standardländer der Liste erscheinen nur als Hinweis „Back into your
  land box“.

### AP 4.3 Deck-Status und Konfliktübersicht · M
- Status je Deck im Seitenmenü: gebaut ✓ · unvollständig (n) · zerlegt. Nicht
  eingescannte Standardländer machen ein Deck nie unvollständig.
- Konfliktübersicht: Karten, die in mehreren Decklisten stehen, und wie viele Kopien fehlen,
  um alle Decks gleichzeitig gebaut zu haben – mit Weiterleitung zu Proxy-Druck oder
  Kaufliste. Standardländer sind ausgenommen.
- **Fertig, wenn** die Übersicht für deine echten Decks stimmt (Stichprobe von Hand) und
  kein Standardland als fehlend oder Konflikt erscheint.
- Umgesetzt: Status je Deck im Seitenmenü (`app/deck-status.ts`): ✓ gebaut (keine Kopie
  fehlt), Zahl = fehlende Kopien (unvollständig), ○ nicht gebaut (keine Karte der Liste
  im Deck: zerlegt oder nie gebaut). Gezählt wird, was „Build deck“ sammelt (Kategorien,
  die zum Deck oder Preis zählen); Standardländer nie. Der Status folgt jeder Änderung an
  Kopien, Orten und Decklisten.
- Seite „Deck conflicts“ (`/conflicts`, `app/deck-conflicts-view.tsx`): Karten in mehreren
  Decklisten mit „im Deck / gelistet“ je Deck, deinen nutzbaren Kopien (verliehene extra)
  und was fehlt, um alle Decks zugleich gebaut zu haben; Fehlendes zuerst. Alle fehlenden
  Kopien über alle Decks lassen sich als Liste kopieren (Kaufliste, Proxy-Drucker); was nur
  verliehen ist, steht stattdessen unter „ask for them back“. Der Proxy-Druck in der App
  kommt mit Phase 5. `GET /decks/needs` liefert dafür auch Name und
  Standardland-Kennung jeder Karte.
- Die Stichprobe mit deinen echten Decks steht noch aus (im Browser auf einer Kopie mit
  Testdecks geprüft).

## Phase 5 – Proxies drucken

### AP 5.1 Druckansicht · M
- Eigene Seite: A4 oder Letter, 3 × 3 Karten in Originalgröße 63 × 88 mm, Schnittmarken,
  wählbarer Abstand.
- Hochauflösende Bilder von Scryfall (Größe `large` oder `png`; gespeichert ist bisher
  nur `normal`, das für den Druck zu grob ist).
- Doppelseitige Karten: Vorder- und Rückseite als zwei einzelne Karten.
- Drucken oder „Als PDF speichern“ übernimmt der Browser. Eine Testseite prüft, ob der
  Drucker die Größe exakt einhält.
- Hat keine Voraussetzungen und kann jederzeit vorgezogen werden.
- **Fertig, wenn** ein ausgedrucktes Blatt deckungsgleich mit einer echten Karte ist.
- Umgesetzt: Seite „Print proxies“ (`/print`, `app/print-view.tsx`, Logik in
  `app/print-sheet.ts`). Karten kommen per Katalogsuche (der Druck, von dem du die meisten
  Kopien hast, sonst der neueste) oder als eingefügte Liste dazu („4 Lightning Bolt“, auch
  mit Set und Nummer); je Karte Anzahl und anderer Druck. Liste und Einstellungen bleiben
  in diesem Browser (AP 5.2 füllt dieselbe Liste).
- Papier A4 oder Letter, Abstand 0 bis zu dem Wert, der 5 mm Rand lässt (A4 5,5 mm,
  Letter 2,5 mm), Schnittmarken an jeder Kartenkante im Rand. Vorschau der Seiten.
- Bilder: Scryfalls `png` (etwa 745 × 1040, rund 300 dpi), abgeleitet aus der gespeicherten
  `normal`-URL (`POST /proxies/cards`); die runden, durchsichtigen Ecken werden schwarz
  gefüllt. Doppelseitige Karten (transform, modal_dfc, reversible_card, Art Series,
  doppelseitige Tokens) kommen als Vorder- und Rückseite; das Katalog-Update merkt sich
  dafür, wie viele Seiten ein eigenes Bild haben.
- „Print...“ lädt erst alle Bilder, dann öffnet sich der Druckdialog des Browsers (auch
  „Als PDF speichern“). „Print a test page“: ein Rahmen von 63 × 88 mm und zwei Lineale
  von 100 mm.
- Im Browser geprüft (Chrome, als PDF): A4, die erste Karte bei 10,5/16,5 mm und genau
  63 × 88 mm groß, eine Seite ohne leeres Zusatzblatt. Am 29.11.2026 auf deinem Drucker
  mit einer echten Karte bestätigt.

### AP 5.2 Druckaufträge aus der App · S–M
- „Drucken“ aus: fehlenden Karten eines Decks (ohne Standardländer), der
  Konfliktübersicht, einer Auswahl in der Sammlung, der Katalogsuche.
- Option: gedruckte Karten als Kopien mit Finish „Paper/Proxy“ direkt ins Deck legen.
  Sie zählen 0 € und erscheinen in der Besitzquote als „Proxy“.
- Proxies sind für Testspiele und Casual-Runden gedacht, nicht für Turniere.
- **Fertig, wenn** „fehlende Karten drucken“ aus einem Deck die Druckansicht mit genau
  diesen Karten öffnet.
- Umgesetzt: „Print proxies“ auf der Deck-Seite (`app/deck-print-dialog.tsx`, Logik in
  `app/print-jobs.ts`): wahlweise die Karten, die du nirgends besitzt, oder alles, was dem
  Deck fehlt (auch was in Lagerorten, anderen Decks oder verliehen ist). Gezählt wird, was
  „Build deck“ sammelt; Standardländer und das Maybeboard nie.
- „Print them as proxies“ auf der Konfliktseite (die Kaufliste, ohne Verliehenes) und
  „Print proxies“ für eine Auswahl in der Sammlung (eine Karte je Kopie). Die Katalogsuche
  hat die Druckseite selbst (AP 5.1).
- Die Druckseite öffnet mit genau diesen Karten; eine Liste, die dort war, wird beiseite
  gelegt und lässt sich wieder dazunehmen (nichts geht verloren: was schon beiseite lag,
  bleibt; eine unverändert geschickte Liste wird nicht beiseite gelegt, sie lässt sich neu
  schicken). Ein Hinweis sagt, woher die Liste kommt.
- Gedruckt wird der Druck der Deckliste, sonst der, von dem du die meisten Kopien hast,
  sonst der neueste spielbare: Papier, Kartengröße, kein Sammlerstück (gold- oder
  übergroße Karten, Jubiläums-Sets). Gewählt wird nach der Karte, nicht nach ihrem Namen
  (`POST /proxies/printings`), auch bei der Suche auf der Druckseite. Das gilt auch beim
  Einlesen von Decklisten ohne Set.
- Aus einem Deck geschickt: „Put them into …“ legt die gedruckten Karten als Kopien mit
  Finish „Paper/Proxy“ (0 €, ohne Heimat-Lagerort) ins Deck, ein History-Eintrag zum
  Rückgängigmachen (`POST /decks/{id}/proxies`). Nur die Karten, die das Deck geschickt
  hat (auch in anderem Druck), höchstens so viele; von Hand dazugenommene bleiben draußen.
  Danach steht im Deck „proxy in deck“, und die Besitzquote zählt Proxies extra: „93 %
  owned: 1 proxy (≈ … as real cards)“. Ein Proxy für eine Karte, von der eine echte Kopie
  frei ist, zählt als besessen; ein Proxy außerhalb des Decks ist keine besessene Kopie.
  Die Konfliktseite zählt Proxies dagegen mit, weil sie ein Deck ebenso füllen.
- Im Browser auf einer Kopie der echten Datenbank geprüft: aus einem Deck genau die
  fehlende Karte, als Proxy ins Deck gelegt und wieder rückgängig gemacht; Konfliktseite
  und Auswahl in der Sammlung öffnen die Druckseite mit ihren Karten.

## Phase 6 – Wert und Handel

### AP 6.1 Preisverlauf · M
- Bei jedem Katalog-Update die Preise der eigenen Drucke speichern (`price_snapshot`),
  dazu den Tageswert der Sammlung.
- Dashboard: Wertkurve, größte Gewinner und Verlierer (7 und 30 Tage), Preiskurve pro Karte.
- Einschränkung: Werte entstehen nur an Tagen, an denen das Backend läuft.
- **Fertig, wenn** nach einigen Tagen Nutzung die Wertkurve Punkte für diese Tage zeigt.
- Umgesetzt: Migration 6 mit `price_snapshot` (Preise je eigenem Druck und Tag) und
  `collection_value` (Wert, Kopien, Kopien ohne Preis je Tag), `backend/price_history.py`.
  Jeder Katalog-Abgleich zeichnet den Tag seiner Preise auf (Datum der Scryfall-Daten),
  auch wenn der Katalog schon aktuell war; ein zweiter Abgleich am selben Tag schreibt ihn
  mit den Kopien von dann neu. Läuft das Backend durch, prüft es den Katalog alle 6 Stunden.
- Übersicht („Collection overview“), Abschnitt „Value over time“ (`app/price-history-view.tsx`):
  Zeitraum 7 Tage, 30 Tage oder alles; Wert am letzten Tag, Änderung im Zeitraum (gegen den
  letzten Tag mindestens so weit zurück, sonst den ersten), Zahl der Tage; Wertkurve mit
  Fadenkreuz und Tooltip (auch per Pfeiltasten); „Biggest movers“: je zehn Drucke mit
  Ausführung, die am meisten gewonnen oder verloren haben, mal deine Kopien.
- Preiskurve je Karte im Karten-Dialog (`app/printing-price-curve.tsx`), eine Linie je
  Ausführung mit Preis (Nonfoil, Foil, Etched). Diagramme: `app/components/line-chart.tsx`.
- Im Browser auf einer Kopie der echten Datenbank mit 42 erfundenen Tagen geprüft (Werte,
  Zeiträume, Tooltip, Tastatur, Handy). Ob die echte Kurve nach einigen Tagen Nutzung
  Punkte für diese Tage zeigt, steht noch aus.

### AP 6.2 Preisalarme · S
- Schwelle pro Karte: über oder unter X € oder Änderung um ±Y %.
- Hinweis beim Öffnen der App (keine Push-Nachrichten).
- **Fertig, wenn** ein Alarm nach einem Katalog-Update mit passender Preisänderung erscheint.
- Umgesetzt: Migration 7 mit `price_alert`, `backend/price_alerts.py`. Ein Alarm gilt einem
  Druck in einer Ausführung (Nonfoil, Foil, Etched): „rises to X € or more“, „falls to X € or
  less“ oder „moves by Y %“ ab dem Preis beim Anlegen. Jeder Katalog-Update prüft die noch
  nicht ausgelösten Alarme mit den Preisen des Tages (direkt nach der Aufzeichnung aus
  AP 6.1); ein ausgelöster merkt sich Tag und Preis.
- Anlegen und Löschen im Karten-Dialog unter der Preiskurve
  (`app/price-alerts-editor.tsx`); der Dialog sagt, ob der Preis die Schwelle schon jetzt
  erreicht (dann löst der Alarm mit dem nächsten Update aus).
- Hinweis beim Öffnen der App: ein Banner über jeder Seite mit den ausgelösten Alarmen,
  „Open card“, „Dismiss“ (löscht den Alarm) und bei „moves by“ „Watch again“ (misst ab dem
  Preis dann neu). Eine Liste aller Alarme steht auf der Übersicht
  (`app/price-alerts-view.tsx`). Keine Push-Nachrichten.
- Im Browser auf einer Kopie der echten Datenbank geprüft: zwei Alarme angelegt, ein
  Katalog-Tag mit 20 % höherem Preis aufgezeichnet, beide erscheinen beim Öffnen.

### AP 6.3 Tauschliste · M
- Automatisch: Kopien in Lagerorten, die keine Deckliste braucht und die über der
  Behalte-Grenze liegen (z. B. 1 je Karte, 4 für 60-Karten-Formate).
- Manuell: Kopien als „zum Tausch/Verkauf“ markieren.
- Liste mit Wert, Link zur Kartensuche auf Cardmarket und Export.
- „Verkauft“ entfernt die Kopie (mit Verlaufseintrag).
- **Fertig, wenn** eine Karte, die in einem Deck gebraucht wird, nie als überzählig erscheint.
- Umgesetzt: Seite „Trade list“ (`/trade`, `app/trade-view.tsx`, Logik in
  `app/trade-list.ts`). Überzählig sind freie Kopien (Lagerort oder ohne Ort) über dem, was
  die Decklisten brauchen, plus der Behalte-Grenze je Karte (einstellbar auf der Seite,
  Standard 0); verliehene Kopien zählen als behalten, Kopien in Decks bleiben. Den Bedarf
  eines Decks decken nur Kopien in diesem Deck und freie Kopien, nicht verliehene oder
  solche in Decks, die die Karte nicht listen. Angeboten werden die wertvollsten, die
  günstigsten bleiben. Gebraucht ist, was „Build deck“ sammelt
  (nicht das Maybeboard). Standardländer sind nie überzählig, Proxies nie Tauschware.
- Manuell: „For trade“ je Kopie im Karten-Dialog oder „Mark for trade“ für eine Auswahl in
  der Sammlung (Migration 8, `ownedcopy.for_trade`, mit Verlauf und Rückgängig). Markierte
  stehen immer auf der Liste.
- Liste mit Grund, Ort und Marktwert, Summe, Suche und Mindestwert, Link zur Kartensuche
  auf Cardmarket, „Copy as a list“ (wie Shops und Moxfield sie lesen) und „Download CSV“.
  „Sold“ entfernt die Kopie (`POST /copies/sell`, Verlauf „Sold …“, Rückgängig holt sie
  samt Markierung zurück).
- Im Browser auf einer Kopie der echten Datenbank geprüft: Ein Deck mit 2 Sol Rings und
  allen 5 Counterspells listet 5 der 7 Sol Rings und keinen Counterspell; Arcane Signets
  nur im Maybeboard stehen alle auf der Liste. Unterwegs behoben: Auf dem Handy machte der
  versteckte Text der Deck-Abzeichen im Seitenmenü die Seite breiter (seit AP 4.3).

## Phase 7 – Karten erfassen und korrigieren

Phase 7 hat zwei Anlässe:

1. **Karten ohne ManaBox-Scan erfassen**, z. B. ein gekauftes Precon, dessen Deckliste
   man nur noch einfügt.
2. **Die Sammlung stimmt nicht.** Stand 01.12.2026 sind 4.093 von 4.218 Exemplaren als
   Englisch erfasst, weil beim Scannen nie eine Sprache gewählt wurde. Dazu kommen Lücken,
   und 4.141 Exemplare haben keinen Ort. Physisch liegen die Karten in Bindern, in einer
   Box nach Farben und in Decks.

Statt nur die deutschen Karten nachzuscannen, wird jeder Ort einmal neu gescannt
(Inventur). So werden Sprache, Lücken und Ort in einem Durchgang richtig. Für
Einzelfälle gibt es eine Durchsicht per Klick.

Reihenfolge: 7.1 → 7.2 → 7.3 → 7.4 → 7.5. Mit dem Scannen in ManaBox (eine Liste je Ort)
kann man sofort anfangen. Die Dateien lassen sich importieren, sobald AP 7.3 fertig ist.

### AP 7.1 Karten aus einer Liste hinzufügen · M
- Neuer Dialog „Add from list“ neben „Import“ in der Sammlung. Als Eingabe dient eine
  eingefügte Liste oder eine ManaBox-CSV. Die Liste darf in jedem Format sein, das der
  Deck-Import schon liest (`app/deck-list.ts`): Moxfield, Arena, MTGO, Archidekt oder
  „4 Lightning Bolt“.
- Anders als der ManaBox-Import (AP 1.1) gleicht der Dialog nichts ab: Jede Zeile wird zu
  neuen Exemplaren. Das passt für einen Einkauf, aber nicht für einen erneuten Scan
  (dafür AP 7.3).
- Druckwahl: Nennt die Zeile ein Set, gilt dieser Druck. Für Zeilen ohne Set gibt es
  das Feld „Set für Karten ohne Angabe“, z. B. das Set des Precons; sonst gilt der neueste
  Druck. Der Deck-Import nimmt dagegen den Druck, den man am häufigsten besitzt. Das wäre
  hier falsch, denn eine gekaufte Karte ist ein neues Exemplar. Dafür bekommt
  `POST /cards/resolve` einen Parameter für das bevorzugte Set.
- Vorschau je Zeile:
  - Bild, Karte und Druck (über den Versionswähler änderbar), Anzahl und Ausführung
    (`*F*` wird Foil, `*E*` Etched).
  - Wie viele Exemplare man schon besitzt, damit eine doppelt eingefügte Liste auffällt.
  - Hinweise „Druck ersetzt“ oder „nicht gefunden“. Nicht gefundene Zeilen lassen sich
    per Katalogsuche zuordnen.
  - Ein Häkchen, mit dem man die Zeile abwählt.
- Für alle Zeilen gemeinsam:
  - Sprache und Zustand, vorbelegt aus den Einstellungen.
  - Ziel „Lagerort“ oder „ohne Ort“.
  - Optional Kaufdatum und ein Gesamtpreis, der nach Marktwert auf die Exemplare
    verteilt wird.
- Standardländer, Tokens und Maybeboard sind vorab abgewählt, denn Basics werden meist
  nicht erfasst (Leitprinzip 6). Mit dem Häkchen holt man sie dazu.
- Angelegt wird über den bestehenden `POST /collection/import`, mit einem
  Verlaufseintrag. Rückgängig entfernt alles.
- **Fertig, wenn**
  - ein Precon aus Moxfield (100 Karten mit Set-Codes) alle Karten außer den Basics im
    gewählten Lagerort anlegt,
  - eine Liste ohne Set-Codes mit „Set: C21“ die C21-Drucke wählt,
  - ein Rückgängig alle Exemplare wieder entfernt.

### AP 7.2 Liste als neues Deck (Precon) · S–M
- Im selben Dialog gibt es als drittes Ziel „Neues Deck“: Name, Format und
  Heimat-Lagerort. Hat die Liste einen Commander-Abschnitt, ist Commander vorgewählt.
- Es entsteht die Deckliste mit den Kategorien der Liste, wie beim Deck-Import
  (AP 3.1/3.2).
- Die neuen Exemplare liegen direkt im Deck. Ihr Heimat-Lagerort ist der gewählte, damit
  „Take apart“ weiß, wohin sie zurückgehen.
- Abgewählte Standardländer stehen trotzdem in der Deckliste; sie gelten nie als
  fehlend. Maybeboard-Karten stehen nur in der Deckliste, ohne Exemplare.
- Deck, Deckliste und Exemplare entstehen in einer Transaktion mit einem
  Verlaufseintrag. Rückgängig entfernt alles.
- **Fertig, wenn** ein Commander-Precon als Deck „built“ ist, ohne fehlende Karten, und
  „Take apart“ die Exemplare in den Heimat-Lagerort bringt.

### AP 7.3 Inventur: einen Ort neu einscannen · L
- Ablauf in ManaBox:
  1. Für jeden Ort (Binder, Farbbox, Deck) eine eigene Liste anlegen.
  2. Mit der richtigen Sprache scannen. Seit M15 steht sie unten links auf der Karte,
     z. B. „MH3 • DE“. Am einfachsten trennt man die deutschen Karten vorher ab und
     scannt sie mit der Sprache Deutsch.
  3. Die Liste als CSV exportieren.

  Ob ManaBox die neue Liste zusätzlich zur alten Sammlung zählt, spielt für die App keine
  Rolle: Importiert wird nur die Liste des Ortes.
- Ablauf in der App: „Inventory“ öffnen, Ort wählen, Datei laden. Eine eingefügte Liste
  geht auch.
- Neues Datenmodell (Migration 9):
  - Tabelle `inventory` mit Start und Ende einer Inventur.
  - `ownedcopy.inventoried_at`: wann das Exemplar in der laufenden Inventur gefunden
    wurde.
- Abgleich je gescanntem Exemplar:
  - Verglichen wird nur mit Exemplaren desselben Drucks (Scryfall-ID), die in dieser
    Inventur nicht schon an einem anderen Ort gefunden wurden.
  - Vorrang in dieser Reihenfolge:
    1. schon an diesem Ort gefunden (ein zweiter Import derselben Datei ändert nichts),
    2. gleiche Ausführung,
    3. gleiche Sprache,
    4. laut App schon an diesem Ort,
    5. ohne Ort,
    6. in einem anderen Lagerort,
    7. in einem anderen Deck.
  - Proxies und verliehene Exemplare werden nicht abgeglichen.
- Ein gefundenes Exemplar übernimmt Ort, Sprache, Ausführung und Zustand aus dem Scan.
  - Kaufpreis, Kaufdatum, Notizen und die Tauschmarkierung bleiben. Nur leere Kauffelder
    werden aus dem Scan gefüllt.
  - Ein Ortswechsel läuft wie das normale Verschieben, samt Heimat-Lagerort bei Decks.
- Gescannte Exemplare ohne Gegenstück in der App werden neu angelegt; das sind die
  Lücken.
- Vorschau in vier Gruppen:
  - „unverändert“,
  - „geändert“, jeweils mit alt → neu (z. B. English → German, ohne Ort → Binder 2,
    aus Deck X geholt),
  - „neu“,
  - „laut App hier, aber nicht gescannt“. Diese Gruppe wird nur angezeigt; gelöscht wird
    nichts.
- Jeder Import ist ein Verlaufseintrag. Rückgängig stellt alle Werte wieder her und
  entfernt die neuen Exemplare. Gegen eine veraltete Vorschau schützt dieselbe Prüfung wie
  in AP 1.1.
- Drucke werden nicht übergreifend abgeglichen. Erkennt ManaBox beim neuen Scan einen
  anderen Druck, entsteht ein neues Exemplar. Das alte bleibt unbestätigt und taucht in
  AP 7.4 auf.
- **Fertig, wenn** auf einer Kopie der Datenbank
  - ein Scan eines Ortes mit 3 deutschen Karten (in der App Englisch) und 2 fehlenden
    Karten genau 3 Sprachen ändert, 2 Exemplare anlegt und alle dem Ort zuweist,
  - derselbe Scan ein zweites Mal nichts ändert,
  - ein in Binder A gefundenes Exemplar beim Scan von Binder B nie noch einmal genommen
    wird.

### AP 7.4 Inventur-Übersicht und Abschluss · M
- Die Seite „Inventory“ zeigt den Fortschritt (gefunden / alle) und je Ort die Zahl der
  gefundenen Exemplare samt Zeitpunkt des Scans.
- Darunter die Exemplare, die noch nicht gefunden wurden, gruppiert nach ihrem bisherigen
  Ort und mit Wert. Verliehene Exemplare zählen nicht als fehlend. Aktionen je Exemplar:
  - „Lost/sold – remove“, mit Verlauf,
  - einem Ort zuweisen und als gefunden markieren,
  - so lassen.
- „Finish inventory“ beendet die Inventur.
- Damit ein alter ManaBox-Gesamtexport (AP 1.1) keine Duplikate vorschlägt: Exemplare,
  die sich nur in Sprache oder Zustand unterscheiden, gelten dort künftig als „schon
  vorhanden“, und die App behält ihren Wert. Bisher würde ein alter Export ohne
  Sprachkorrektur jede korrigierte Karte als „neu“ und zugleich als „nicht mehr im
  Export“ zeigen.
- **Fertig, wenn**
  - nach dem Scan aller Orte die Übersicht genau die Exemplare als fehlend zeigt, die in
    keinem Scan vorkamen,
  - ein alter, rein englischer ManaBox-Export keine Duplikate vorschlägt.

### AP 7.5 Sprach-Durchsicht per Klick · M
- Für Einzelfälle und Nachzügler, ohne ManaBox: Seite „Language check“.
  - Auswahl nach Ort (auch „ohne Ort“) und mit den Filtern der Sammlung (Farbe, Typ,
    Set).
  - Sortierung passend zur physischen Ordnung: Farbe → Name (für die Box), Set → Nummer
    oder Name.
- Je Exemplar eine Kachel, nicht je Druck wie in der Sammlung. Die Kachel zeigt Bild,
  Name, Set und Nummer und die heutige Sprache.
- Antippen markiert ein Exemplar. Unten steht „N copies → German“; die Zielsprache ist
  wählbar, und vor dem Speichern kommt eine Vorschau.
- Gespeichert wird über `PUT /copies/bulk` mit den IDs der Exemplare, mit Verlauf und
  Rückgängig. Die Massenbearbeitung der Sammlung reicht dafür nicht: Sie ändert immer
  alle Exemplare eines Drucks.
- Für das Handy ausgelegt: Die App läuft auf dem Pi, und die Karten hat man in der Hand.
- **Fertig, wenn**
  - in einem Ort mit 200 Exemplaren 10 angetippte Exemplare deutsch werden,
  - die übrigen Exemplare derselben Drucke unverändert bleiben,
  - Rückgängig alles zurücknimmt.

---

## Offene Entscheidungen

Keine.

## Getroffene Entscheidungen

| Frage | Entscheidung | Datum |
|---|---|---|
| Auch im Code `binder` → `location` umbenennen oder nur in der Oberfläche? | Auch im Code und in der Datenbank (umgesetzt in AP 2.1). | 27.11.2026 |
| Bleibt „ohne Ort“ erlaubt? | Ja, z. B. für frisch importierte Karten („Unassigned“). | 27.11.2026 |
| Sollen Proxies im Deck beim Bauen automatisch gegen echte Karten getauscht werden, sobald eine frei ist? | Nein: als Vorschlag in der Entnahmeliste, nicht vorausgewählt (umgesetzt in AP 4.1, Empfehlung übernommen). | 28.11.2026 |
| Welche Kategorie-Vorlagen je Format? | Commander und 60-Karten-Constructed (umgesetzt in AP 3.2, Empfehlung übernommen). | 28.11.2026 |
| Zählen Snow-Covered-Länder und Wastes auch als Standardland? | Ja, alles mit dem Supertyp „Basic“; sie dürfen auch beliebig oft ins Deck (umgesetzt in AP 3.1, ohne Einwände). | 28.11.2026 |
| Behalte-Grenze für die Tauschliste | Einstellbar, Standard 0 je Karte: alles, was keine Deckliste braucht, ist Tauschware (Empfehlung war 1; umgesetzt in AP 6.3). | 29.11.2026 |
| Welche Kopien kommen auf die Tauschliste, wenn mehr da sind als behalten werden? | Die wertvollsten; die günstigsten bleiben (Empfehlung war umgekehrt). | 29.11.2026 |
| Zählt das Maybeboard bei der Tauschliste als gebraucht? | Nein, gebraucht ist wie bei „Build deck“ nur Haupt- und Sideboard (Empfehlung war ja). | 29.11.2026 |
| Hält „Verkauft“ den Verkaufspreis fest? | Nein, die Kopie wird nur entfernt, mit Verlauf und Rückgängig (Empfehlung übernommen). | 29.11.2026 |
| Wohin kommen die Karten einer eingefügten Liste? | Wahlweise in einen Lagerort, ohne Ort oder als neues Deck, in dem die Exemplare direkt liegen (AP 7.1/7.2, Empfehlung übernommen). | 01.12.2026 |
| Precon-Auswahl aus einem Katalog (MTGJSON)? | Nicht nötig, Text einfügen reicht (Empfehlung war: später als eigenes AP). | 01.12.2026 |
| Wie werden die falschen Sprachen korrigiert? | Scan-Liste plus Durchsicht per Klick (Empfehlung übernommen). Weil die Sammlung ohnehin Lücken hat und neu gescannt wird, wird die Scan-Liste zur Inventur je Ort (AP 7.3/7.4). Sie klärt Sprache, Lücken und Ort zugleich. | 01.12.2026 |
| Wie sind die Karten physisch sortiert? | Teils in Bindern, teils nach Farben in einer Box, der Rest in Decks. Die Inventur geht deshalb je Ort, die Durchsicht sortiert nach Farbe und Name oder nach Set. | 01.12.2026 |

## Bewusst nicht geplant

Physische Binder-Seitenansicht, Wunschliste, Smart Binder (gespeicherte Suchen),
Set-Vervollständigung und Commander-Vorschläge. Ebenso (Stand 01.12.2026): eine
Precon-Auswahl aus MTGJSON, Listen mit deutschen Kartennamen (eingefügte Listen müssen
englische Namen haben, wie Moxfield und Archidekt sie exportieren) und Kartenbilder in
der Sprache des Exemplars.
