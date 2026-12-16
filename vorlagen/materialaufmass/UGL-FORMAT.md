# UGL-Datei (ADDISON-Import) – Formatvorlage Frey Haustechnik

Abgeleitet aus der echten Datei `B0261204.002` (Schlingmann). Der Generator (`ugl.py`) reproduziert diese Datei
**byte-identisch** – das Format ist damit verifiziert. Die Datei wird nie von Hand geschrieben, sondern immer von
`materialaufmass.py` aus derselben JSON wie das PDF erzeugt.

## Datei

| Eigenschaft | Wert |
|---|---|
| Dateiname | `B0JJMMTT.NNN` – Datum des Aufmaßes, `NNN` = laufende Nummer am Tag (`ugl.dateinummer`, Standard 001) |
| Zeichensatz | ASCII (Umlaute umschrieben: ä→ae, ß→ss, °→„ Grad“, Ø→D …) |
| Zeilen | genau 200 Zeichen, mit Leerzeichen aufgefüllt, Zeilenende CR LF, auch nach der letzten Zeile |
| Aufbau | 1 × `KOP`, je Artikel 1 × `POA` + 0…n × `POT`, 1 × `END` |

## Satzarten (Spalten 1-basiert)

**KOP – Kopf**

| Spalte | Länge | Inhalt | Beispiel |
|---|---|---|---|
| 1–3 | 3 | `KOP` | |
| 14–23 | 10 | Kundennummer ADDISON | `70006` |
| 24–38 | 15 | Kurzname | `PASCHLINGMANN` |
| 41–90 | 50 | Belegbezeichnung | `SCHLINGMANN SUSANNE - BAD MATERIAL` |
| 91–105 | 15 | Kommission | `SCHLING-01` |
| 106–113 | 8 | fest `00000000` | |
| 114–116 | 3 | Währung `EUR` | |
| 117–121 | 5 | UGL-Version `04.00` | |
| 122–161 | 40 | Firma | `Frey Haustechnik` |
| 162–169 | 8 | Datum JJJJMMTT | `20261204` |

**POA – Artikelposition**

| Spalte | Länge | Inhalt |
|---|---|---|
| 1–3 | 3 | `POA` |
| 4–13 / 14–23 | 10 / 10 | Positionsnummer, zweimal identisch, mit Nullen (`0000000001`) |
| 24–38 | 15 | Artikelnummer Großhandel |
| 39–49 | 11 | Menge mit 3 impliziten Nachkommastellen (`00000007000` = 7, `00000000050` = 0,050) |
| 50–89 | 40 | Artikeltext 1 |
| 90–129 | 40 | Artikeltext 2 |
| 163–171 | 9 | Gliederung `01.GG.PPP` (GG = Warengruppe, PPP = Position in der Gruppe) |
| 182 | 1 | `H` |
| 184–186 | 3 | Einheit: `M`, `ST`, `RO` (in echten Dateien belegt); weitere nach erstem Import prüfen |

**POT – Positionstext** (gehört zur vorangehenden POA, gleiche Positionsnummer und Gliederung)

| Spalte | Länge | Inhalt |
|---|---|---|
| 1–3 | 3 | `POT` |
| 4–23 | 20 | Positionsnummer wie POA |
| 24–162 | 139 | Text |
| 163–171 | 9 | Gliederung |

- Erste Position einer Warengruppe: `Material - <Warengruppe> |`, ggf. gefolgt vom Prüfhinweis.
- Prüfhinweis: `PRUEFEN <Aufmaß-Pos.>: <Notiz>; Lieferschein; Artikelnummer fehlt; 0,5 m = 0,050 RO`.
  Die Pos.-Nummer (z. B. `02.05`) ist dieselbe wie im PDF → Büro findet die Stelle sofort.

**END – Abschluss**: `END` + Text ab Spalte 4, z. B. `SCHLINGMANN - PREISPFLEGE IM BELEG`.

## Warengruppen – dynamisch

Es gibt **keine festen Gruppen**. Jede Position trägt `material_group`; es entstehen nur die Gruppen, die im Aufmaß
vorkommen, fortlaufend nummeriert (01.01, 01.02 …). Sortiert wird wie in der Beispieldatei:
Rohre → Fittings → Rotguss/Gewinde → Sanitär-Einbauteile → Abwasser → Befestigung → Heizungsrohre → Heizungszubehör
→ Sonstiges → Isolierung; gleicher Rang in Reihenfolge des Aufmaßes.

| Aufmaß | entstehende Gruppen (Beispiel) |
|---|---|
| Fertigmontage mit ein paar Bögen | 01.01 Kupfer-Pressfittings |
| Badsanierung (Schlingmann) | Mepla-Rohre, Mepla-Pressfittings, Rotguss- und Gewindefittings, Sanitär-Einbauteile, Abwasser, Befestigung, Heizungsrohre, Heizungszubehör, Rohrisolierung |
| Heizraum Wärmepumpe | Mepla-Rohre, Mepla-Pressfittings (TW: WW/KW/Speicherzulauf), Kupferrohre, Kupfer-Pressfittings (Heizung VL/RL, Innen-/Außeneinheit), Befestigung, Rohrisolierung |

## Mengen und Einheiten

- Menge = Summe aus der Gesamtliste des PDFs (gleicher Artikel aus mehreren Abschnitten wird eine UGL-Zeile).
- Rechnet der Großhandel anders ab als aufgemessen: `ugl.unit` + `ugl.per_unit`.
  Beispiel Lochband, aufgemessen 0,5 m, Rolle à 10 m → `"ugl": {"unit": "RO", "per_unit": 10}` → `0,050 RO`.
- Automatische Kontrolle: Datei wird zurückgelesen, Satzlängen/Satzarten geprüft (Prüfung 9) und jede Menge
  gegen die Gesamtliste gerechnet (Prüfung 10). Bei Abweichung wird **keine** Datei ausgegeben.

## Keine Preise

Die Datei enthält nur Artikel, Mengen und Texte. Preise pflegt das Büro im ADDISON-Beleg („PREISPFLEGE IM BELEG“).
