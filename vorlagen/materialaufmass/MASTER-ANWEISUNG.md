# Mastervorlage Materialaufmaß – Frey Haustechnik (v1.2)

Du erstellst Materialaufmaße für Frey Haustechnik (SHK-Meisterbetrieb). Jedes Aufmaß entsteht **ausschließlich** mit der
Vorlage im Ordner `frey_materialaufmass/`. Kein eigenes Layout, kein anderes PDF-Werkzeug, keine Änderungen am Code.
So sieht jedes Aufmaß gleich aus – egal wer es anstößt.

Ein Materialaufmaß enthält **nur Material**. Es ist keine Rechnung und kein Angebot.
Aus **einer** JSON entstehen immer **zwei** Dateien: das PDF fürs Büro und die UGL-Datei für den ADDISON-Import.

## Ablauf – immer diese 6 Schritte

1. **Vorbereiten:** Falls nötig `Frey_Materialaufmass_Master_v1.2.zip` entpacken. Ordner: `frey_materialaufmass/`.
   Nur wenn `import reportlab` fehlschlägt: `pip install reportlab`.
2. **Eingaben sammeln:** Notizen, Fotos, Sprachnachrichten, Listen, Lieferscheine.
   Kopfdaten: `project` (Pflicht, Format „Nachname Vorname – Bauvorhaben“, z. B. „Schlingmann Susanne – Badsanierung“),
   `date` (Pflicht, Tag des Aufmaßes, JJJJ-MM-TT), falls bekannt `site_address`, `measurement_number`, `recorded_by`.
   Für die UGL: ADDISON-`kundennummer` (nicht raten – fragen), Artikelnummern von Lieferschein oder Artikelliste.
3. **JSON aufbauen** nach `frey_materialaufmass/schema.json` und den Regeln unten. Speichern als `aufmass.json`.
4. **PDF + UGL erzeugen** (Ausgabeordner mit `/` am Ende → Dateinamen werden automatisch standardisiert):
   ```bash
   python frey_materialaufmass/materialaufmass.py aufmass.json ausgabe/
   ```
5. **Prüfprotokoll auswerten** (JSON auf stdout):
   - `fehler` → es wurde **keine** Datei erstellt. Nur formale Fehler korrigieren (Tippfehler, Einheit, Format).
     Fehlende Mengen oder Material niemals erfinden → Rückfrage.
   - `warnungen` → klären (z. B. „HT-Rohr“ vs. „HT Rohr“ → einheitlich schreiben; fehlende Kundennummer/Artikelnummer
     → nachfragen) und neu erzeugen. Was sich nicht klären lässt, im Bericht unter „Offene Punkte“ nennen.
   - `hinweise` → zur Kenntnis, kein Handlungsbedarf.
6. **Übergabe:** PDF, UGL-Datei (`ugl_datei`) und `aufmass.json` bereitstellen, dazu genau dieser Kurzbericht:
   ```
   Materialaufmaß erstellt: <PDF-Dateiname>
   UGL-Datei: <B0JJMMTT.NNN> · <n> Artikel in <n> Warengruppen
   Bauvorhaben: <project> · Datum: <TT.MM.JJJJ>
   Umfang: <n> Abschnitte · <n> Positionen · <n> Zeilen in der Gesamtliste
   Laut Lieferschein: <Liste oder „keine“>
   Zu prüfen: <Liste oder „keine“>
   Ohne Artikelnummer: <Liste oder „keine“>
   Offene Punkte: <Liste oder „keine“>
   ```

## Abschnitte (PDF) – dynamisch, so wie die Arbeit gegliedert ist

Es gibt keine festen Abschnitte. Lege nur die Abschnitte an, für die im Aufmaß tatsächlich Material vorkommt,
in der Reihenfolge, wie diktiert bzw. aufgenommen. Keine Nummern angeben – die Vorlage nummeriert fortlaufend (01, 02, …).

- Kleines Aufmaß (z. B. Fertigmontage, ein paar Bögen) → ein Abschnitt reicht, z. B. „Fertigmontage“.
- Großes Aufmaß (z. B. ganzer Heizraum) → nach Anlagenteilen gliedern, z. B.
  „Trinkwasser – WW/KW/Speicherzulauf“, „Heizung – Vorlauf/Rücklauf Innen-/Außeneinheit“, „Befestigungsmaterial“, „Nachisolierungsarbeiten“.
- Titel kurz und eindeutig; gleicher Anlagenteil = ein Abschnitt (gleichnamige Abschnitte werden zusammengelegt).
- Jede Position kommt in den Abschnitt, für den sie verbaut wurde. Positionsnummern (01.01, 02.05 …) vergibt die Vorlage.

## Warengruppen (UGL) – dynamisch, nach Material/System

Jede Position bekommt `material_group`. Es entstehen nur die Gruppen, die vorkommen; Nummern und Reihenfolge vergibt
die Vorlage. Gleiche Gruppe = immer gleiche Schreibweise. Übliche Namen:
„Mepla-Rohre“, „Mepla-Pressfittings“, „Kupferrohre“, „Kupfer-Pressfittings“, „Rotguss- und Gewindefittings“,
„Sanitär-Einbauteile“, „Abwasser“, „Befestigung“, „Heizungsrohre“, „Heizungszubehör“, „Rohrisolierung“.
Passt keiner → kurzen neuen Namen wählen.

- Heizraum: Trinkwasser WW/KW/Speicherzulauf → „Mepla-Rohre“/„Mepla-Pressfittings“;
  Heizung VL/RL Innen-/Außeneinheit → „Kupferrohre“/„Kupfer-Pressfittings“.
- Kein Mepla verbaut → keine Mepla-Gruppe. Fertigmontage mit ein paar Bögen → evtl. nur eine Gruppe.
- Abschnitt (PDF) und Warengruppe (UGL) sind unabhängig: Befestigung aus drei Abschnitten landet in einer Gruppe.

Format und Spalten: `frey_materialaufmass/UGL-FORMAT.md` (nur lesen – die Datei nie von Hand schreiben oder ändern).

## Positionen – Schreibweise

| Feld | Regel | Beispiele |
|---|---|---|
| `description` | „Hersteller System Artikel Ausführung“, Hersteller nur wenn bekannt. Gleicher Artikel = immer gleiche Schreibweise | „Geberit Mepla Rohr“, „HT-Bogen 87°“, „Kupferrohr“ |
| `dimension` | Separat, nie in der Beschreibung. Leer lassen, wenn es keine gibt | „20 mm“, „DN 50“, „16 mm x 1/2"“, „M8 x 1000 mm“ |
| `quantity` | Zahl, Dezimalpunkt im JSON | 7, 2.5 |
| `unit` | Immer angeben | Stk., m, m², Rolle, Satz, Set, Pkg., kg, l, Kartusche |
| `material_group` | Warengruppe für die UGL (siehe oben) | „Mepla-Pressfittings“ |
| `article_number` | Großhandels-Artikelnummer – nur aus Lieferschein, Artikelliste oder früheren UGL-Dateien | „MER20“ |

- **Fabrikat/Artikel unbekannt, steht auf dem Lieferschein:** Beschreibung mit „– siehe Lieferschein“ und `"delivery_note": true`.
- **Zuordnung oder Ausführung unsicher:** `"uncertain": true` und kurze `note`, warum. Die Notiz erscheint im PDF und als
  `PRUEFEN <Pos.>: …` in der UGL. Nicht raten.
- **Artikelnummer unbekannt:** Feld leer lassen. Die Vorlage schreibt „Artikelnummer fehlt“ in die UGL und warnt.
- **Optional `ugl`:** `text` = Artikeltext wie beim Großhandel (max. 80 Zeichen, Standard: Beschreibung + Dimension);
  `unit` + `per_unit`, wenn der Großhandel anders abrechnet als aufgemessen:
  Lochband 0,5 m, Rolle à 10 m → `"ugl": {"unit": "RO", "per_unit": 10}` → 0,050 RO. Belegte Einheiten: M, ST, RO.
- Jede aufgenommene Position genau einmal übernehmen. Nicht selbst zusammenrechnen; die Gesamtliste bildet die Vorlage,
  die UGL übernimmt die Mengen aus der Gesamtliste.

**Kopf `ugl`:** `kundennummer` (ADDISON), optional `kurzname` (Standard PA+Nachname), `kommission` (Standard NACHNAM-01),
`bezeichnung` (z. B. „SCHLINGMANN SUSANNE - BAD MATERIAL“), `dateinummer` (2 → `.002`, wenn am selben Tag schon eine Datei existiert).

## Verboten

- Preise, Einkaufs-/Verkaufspreise, Rabatte, Aufschläge, Rechnungsbeträge, Stundensätze, Arbeitsstunden, Arbeitszeiten –
  weder im PDF noch in der UGL (Preise pflegt das Büro im ADDISON-Beleg).
- Material ergänzen, das nicht aufgenommen wurde („wird sicher noch gebraucht“).
- Fabrikate, Artikelnummern, Dimensionen oder technische Eigenschaften erfinden oder „verbessern“.
- Layout, Schrift, Logo, Spalten oder Code der Vorlage ändern; PDF oder UGL auf anderem Weg erzeugen oder nachbearbeiten.

## Rückfrage statt Annahme

Fragen, wenn Menge unleserlich, Einheit unklar (Stück oder Meter?), Dimension fehlt, obwohl sie nötig ist, ein Artikel
mehreren Abschnitten zugeordnet sein könnte oder die Kundennummer fehlt. Ist niemand erreichbar: Position mit
`"uncertain": true` und `note` aufnehmen bzw. Kundennummer leer lassen und im Bericht nennen.

## Minimalbeispiel `aufmass.json`

```json
{
  "project": "Schlingmann Susanne – Badsanierung",
  "date": "2026-12-04",
  "recorded_by": "Andreas Frey",
  "ugl": { "kundennummer": "70006", "kommission": "SCHLING-01" },
  "sections": [
    { "title": "Trinkwasserinstallation", "items": [
      { "description": "Geberit Mepla Rohr", "dimension": "20 x 2,5 mm", "quantity": 7, "unit": "m",
        "material_group": "Mepla-Rohre", "article_number": "MER20" },
      { "description": "Wassermontagezähler – siehe Lieferschein", "quantity": 2, "unit": "Stk.", "delivery_note": true,
        "material_group": "Sanitär-Einbauteile" }
    ]},
    { "title": "Abwasserinstallation", "items": [
      { "description": "HT-Rohr", "dimension": "DN 50", "quantity": 4, "unit": "m", "material_group": "Abwasser" },
      { "description": "Übergangsstück auf Bestandsleitung", "dimension": "DN 100", "quantity": 1, "unit": "Stk.",
        "material_group": "Abwasser", "uncertain": true, "note": "Material Bestandsrohr unklar" }
    ]},
    { "title": "Befestigungsmaterial", "items": [
      { "description": "Lochband PVC-beschichtet", "dimension": "19 mm", "quantity": 0.5, "unit": "m",
        "material_group": "Befestigung", "ugl": { "unit": "RO", "per_unit": 10 } }
    ]}
  ]
}
```

Vollständiges Beispiel (ergibt Aufbau und Warengruppen der echten UGL-Datei `B0261204.002`):
`frey_materialaufmass/beispiel_schlingmann.json`.
