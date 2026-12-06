# Neue Funktionen seit dem 26.11.2026

Was seit Beginn der Weiterentwicklung (erster eigener Commit am 26.11.2026) dazugekommen
ist, Stand 01.12.2026. Details und Entscheidungen stehen in [ROADMAP.md](ROADMAP.md).

## Grundlage

- Windows-Startskript (`run_server.ps1`); das Backend lauscht nur noch auf localhost.
- Versionierte Datenbank-Migrationen, vor jeder Migration automatisch ein Backup.
- Testbasis: `npm test` prüft Frontend und Backend.

## Sammlung

- ManaBox-Import ohne Duplikate, mit Vorschau „neu / schon da / nicht mehr im Export“.
- Export als CSV (ManaBox- und Moxfield-Format) und Datenbank-Backup per Knopf.
- ManaBox-CSV direkt in einen Lagerort oder ein Deck importieren: Verglichen wird nur mit
  dem, was dort liegt; ein zweiter Import derselben Datei ändert nichts.
- Verlauf aller Änderungen mit schrittweisem Rückgängig.
- Karten aus einer eingefügten Liste hinzufügen, z. B. ein Precon. Importiert wird erst,
  wenn jede Zeile Druck, Sprache und Zustand hat; das geht für alle Zeilen auf einmal
  oder einzeln. Optional wird ein Gesamtpreis nach Marktwert verteilt. Mit einem Häkchen
  wird daraus gleich ein Deck, in dem die Karten liegen.

## Lagerorte, Decks, Verleih

- Aus Bindern werden Lagerorte mit Typ (Binder, Box, Deckbox); das Seitenmenü ist nach
  Lagerorten, Decks und Verliehenem gegliedert.
- Decks sind eigene Orte; jede Kopie merkt sich ihren Heimat-Lagerort; ein Lagerort lässt
  sich in ein Deck umwandeln.
- Verleihen an Personen mit Datum; „Mark as returned“ bringt alles heim.

## Deckbuilding

- Deck-Editor: Karten aus dem Katalog, Anzahl, Druckwahl, Besitzstatus je Karte.
- Die Deckliste zeigt die Version der Karten, die im Deck stecken: Beim Bauen oder
  Zuordnen nimmt jeder Eintrag den Druck seiner Exemplare an (mit Rückgängig).
- Decklisten importieren und exportieren (Moxfield, Arena, MTGO, Archidekt samt Kategorien).
- Kategorien mit Vorlagen (Commander, 60 Karten) und Drag & Drop; Ansichten als Stapel,
  Liste oder Text.
- Statistiken (Manakurve, Farben, Typen, Preise, Besitzquote) und Formatprüfung
  (Kartenzahl, Singleton, Farbidentität, Legalität).

## Decks physisch nutzen

- „Build deck“: Entnahmeliste nach Fundort, auch aus anderen Decks, mit Tauschvorschlag
  für Proxies.
- „Take apart“: Rückräumliste nach Heimat-Lagerort, wahlweise nur Aufräumen.
- Deck-Status im Seitenmenü und eine Konfliktseite für Karten in mehreren Decks, mit
  Kaufliste und den verliehenen Karten.

## Proxies

- Druckseite: 3 × 3 Karten in Originalgröße auf A4 oder Letter, mit Schnittmarken,
  Testseite und beiden Seiten doppelseitiger Karten.
- Drucken aus dem Deck, der Konfliktseite oder einer Sammlungsauswahl; gedruckte Karten
  lassen sich als Proxies ins Deck legen.

## Wert und Handel

- Preisverlauf: Wertkurve der Sammlung, größte Gewinner und Verlierer, Preiskurve je Karte.
- Preisalarme (über/unter X €, ±Y %) mit Hinweis beim Öffnen der App.
- Tauschliste mit überzähligen und markierten Kopien, Behalte-Grenze, Cardmarket-Link,
  Export als Text und als CSV für TCG PowerTools (zum Einstellen auf Cardmarket) und „Sold“.
