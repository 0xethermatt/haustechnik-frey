# Materialaufmaß – PDF- und UGL-Vorlage

Zentrale, wiederverwendbare Vorlage für Materialaufmaße (Sanitär, Heizung, Trinkwasser, Abwasser, Badsanierung).
Daten kommen als JSON, das Design steckt ausschließlich in `layout.py`. Neue Baustellen brauchen keine Designanpassung.
Aus derselben JSON entsteht zusätzlich die **UGL-Datei für ADDISON** (`B0JJMMTT.NNN`, Format in `UGL-FORMAT.md`).

**Nur Material.** Keine Preise, Stundensätze, Arbeitszeiten oder Rabatte – solche Felder oder Texte werden abgelehnt.

## Mastervorlage für Agenten

Für Agenten gibt es **ein** Paket, das immer gleich ausgeführt wird:
`dist/Frey_Materialaufmass_Master_v1.2.zip` (Code, Schrift, Logo, Schema, Beispiel, `MASTER-ANWEISUNG.md`, `UGL-FORMAT.md`, `SKILL.md`).

- **ChatGPT / Custom GPT:** Inhalt von `MASTER-ANWEISUNG.md` in die *Instructions* kopieren, ZIP als *Knowledge* hochladen, *Code Interpreter* einschalten.
- **Claude:** ZIP als Skill hochladen (enthält `SKILL.md`) oder `MASTER-ANWEISUNG.md` als Projektanweisung + ZIP als Projektdatei.
- **Andere Agenten:** ZIP bereitstellen, `MASTER-ANWEISUNG.md` als Systemanweisung.

Änderungen an Vorlage oder Anweisung: hier im Repo vornehmen, `VORLAGE_VERSION` in `materialaufmass.py` erhöhen,
`python paket_bauen.py` ausführen und das neue ZIP beim Agenten austauschen. Jedes PDF trägt die Vorlagenversion im Prüfvermerk.

## Dateien

| Datei | Zweck |
|---|---|
| `materialaufmass.py` | Prüft die Daten, bildet die Gesamtliste, führt die Qualitätskontrolle durch, erzeugt das PDF |
| `ugl.py` | UGL-Satzarten KOP/POA/POT/END schreiben und lesen (byte-identisch zur echten ADDISON-Datei geprüft) |
| `UGL-FORMAT.md` | Spaltenbeschreibung der UGL-Datei, Warengruppen, Einheiten |
| `layout.py` | Design: Farben, Schriften, Kopf-/Fußzeile, Tabellen (einzige Stelle für Gestaltungsänderungen) |
| `schema.json` | JSON-Schema der Eingabedaten |
| `beispiele/schlingmann-badsanierung.json` | Beispiel, nachgebildet aus der echten UGL `B0261204.002` |
| `MASTER-ANWEISUNG.md` | Verbindliche Arbeitsanweisung für Agenten |
| `paket_bauen.py` / `dist/` | Baut das Master-ZIP |
| `../assets/` | Logo (`logo-mark.svg`) und Schrift (Open Sans) |

## Verwendung

```bash
pip install reportlab          # einmalig
python materialaufmass.py beispiele/schlingmann-badsanierung.json ausgabe/   # PDF + UGL, Standard-Dateinamen
python materialaufmass.py beispiele/schlingmann-badsanierung.json mein.pdf    # eigener PDF-Name, UGL daneben
python materialaufmass.py aufmass.json ausgabe/ --ohne-ugl                    # nur PDF
```

Standard-Dateiname: `Materialaufmass_<Bauvorhaben>_<JJJJ-MM-TT>[_<Aufmaßnummer>].pdf`.

- Ausgabe auf stdout: Prüfprotokoll als JSON (`pruefungen`, `warnungen`, `hinweise`, `gesamtliste`).
- **Fehler** (Pflichtfeld fehlt, Menge ≤ 0, Preis-/Stundenangaben, unbekannte Felder, UGL-Kontrolle fehlgeschlagen) → keine Datei, Exit-Code 1.
- **Warnungen** (z. B. „HT-Rohr“ und „HT Rohr“ nicht zusammengefasst, gleicher Artikel mit verschiedenen Einheiten) → PDF wird erstellt.
  Mit `--streng` wird dann abgebrochen (Exit-Code 2), z. B. für vollautomatische Abläufe.
- Aus Python: `from materialaufmass import erzeugen; protokoll = erzeugen(daten_dict, "ausgabe.pdf")`.

## Datenaufbau (Kurzfassung, vollständig in `schema.json`)

```json
{
  "project": "Schlingmann Susanne – Badsanierung",
  "date": "2026-12-04",
  "site_address": "optional", "measurement_number": "optional", "recorded_by": "optional", "remarks": "optional",
  "sections": [
    { "title": "Trinkwasserinstallation", "items": [
      { "description": "Geberit Mepla Rohr", "dimension": "20 mm", "quantity": 7, "unit": "m" },
      { "description": "Geberit Duschrinne – siehe Lieferschein", "quantity": 1, "unit": "Stk", "delivery_note": true },
      { "description": "Übergangsstück auf Bestand", "dimension": "DN 100", "quantity": 1, "unit": "Stk",
        "uncertain": true, "note": "Material Bestandsrohr unklar" }
    ]}
  ]
}
```

## Regeln, die automatisch umgesetzt werden

- **Dynamische Abschnitte:** Titel frei, Reihenfolge wie übergeben, nur belegte Abschnitte, gleichnamige werden zusammengelegt,
  Nummern fortlaufend 01, 02, … (vergibt immer die Vorlage).
- Einheiten werden vereinheitlicht (`stk`/`Stück` → `Stk.`, `lfm` → `m`, `paket` → `Pkg.` …), Dimensionen ebenso (`20mm` → `20 mm`, `DN50` → `DN 50`).
- **Gesamtliste:** zusammengefasst wird nur bei gleicher Bezeichnung, gleicher Dimension, gleicher Einheit und gleichem Fabrikat/Artikelnummer.
  Unterschiedliche Dimensionen bleiben immer getrennt; ähnliche Schreibweisen werden nicht zusammengeführt, sondern als Warnung gemeldet.
- **Lieferscheinpositionen** (`delivery_note` oder „siehe Lieferschein“ im Text) und **unklare Positionen** (`uncertain`)
  werden in den Abschnitten markiert und in der Gesamtliste separat aufgeführt.
- Die Gesamtliste wird nach dem Erzeugen unabhängig nachgerechnet; bei Abweichung wird kein PDF ausgegeben.
- **UGL:** Warengruppen dynamisch aus `material_group` (nur vorkommende, Sortierung wie in der Beispieldatei),
  Menge aus der Gesamtliste, Prüfhinweise als `PRUEFEN <Pos.>` mit der Positionsnummer aus dem PDF, fehlende Artikelnummer → Warnung.
  Die Datei wird zurückgelesen und gegen die Gesamtliste gerechnet (Prüfungen 9 und 10).
- Tabellenkopf wiederholt sich bei Seitenumbruch, lange Beschreibungen brechen um, Abschnitte werden möglichst zusammengehalten.

## Hinweise für Agenten

- Nur aufgenommenes Material übernehmen. Nichts ergänzen, keine Fabrikate, Artikelnummern oder Eigenschaften erfinden.
- Unbekanntes Fabrikat → Position trotzdem aufnehmen, mit „– siehe Lieferschein“ oder `uncertain: true` und kurzer `note`.
- Nach dem Erzeugen `warnungen` prüfen und klären, bevor das PDF ans Büro geht.

## Design ändern

Alle Farben, Abstände, Schriftgrößen und Spaltenbreiten stehen in `layout.py` (oben). Änderungen dort gelten für alle künftigen Aufmaße.
