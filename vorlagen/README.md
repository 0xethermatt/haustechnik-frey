# PDF-Vorlagen für Agenten: Angebot & Aufmaß

Ausfüllbare PDF-Vorlagen im Frey-Design (A4, DIN 5008), gebaut für automatisches Befüllen durch KI-Agenten.
Menschen können sie genauso am Tablet ausfüllen oder ausdrucken.

| Datei | Inhalt |
|---|---|
| `Frey_Angebot_Vorlage.pdf` | Angebot, 2 Seiten: Briefkopf, Empfänger, Positionen (max. 22), Summen, Hinweise, Auftragserteilung |
| `Frey_Aufmass_Vorlage.pdf` | Aufmaß, 3 Seiten: Aufmaßtabelle (max. 18), Vor-Ort-Aufnahme Wärmepumpe, Fotos/Skizze/Notizen |
| `felder.json` | Alle Feldnamen mit Bedeutung, Typ (`text`/`haken`) und Vorgabe |
| `ausfuellen.py` | JSON rein → fertiges PDF raus (rechnet Summen selbst) |
| `beispiele/*.json` | Vollständige Beispiel-Eingaben |
| `quelle/` | Generator der Vorlagen (Layout ändern → `python quelle/erzeugen.py quelle/fonts ../public/logo-mark.svg .`) |

## Ablauf für den Agenten

1. Daten sammeln (Kunde, Auftrag, Aufmaß) und eine JSON-Datei nach `beispiele/` aufbauen.
2. `pip install pypdf` (einmalig), dann:
   ```bash
   python ausfuellen.py angebot daten.json Angebot_A-2026-001.pdf
   python ausfuellen.py aufmass daten.json Aufmass_AU-2026-001.pdf
   ```
3. Die Ausgabe (JSON auf stdout) prüfen: `summen` (netto, mwst, brutto) und `warnungen` (zu lange Texte).
4. Standard ist **flach** (nicht mehr bearbeitbar, für den Kunden). Mit `--offen` bleiben die Felder bearbeitbar, z. B. als Entwurf fürs Büro.

## Angebot – Eingabe

```json
{
  "empfaenger": "Name\nStraße Nr.\nPLZ Ort",
  "angebot_nr": "A-2026-001", "datum": "16.12.2026", "kunden_nr": "K-1001",
  "bauvorhaben": "Heizungstausch", "gueltig_bis": "13.01.2027",
  "betreff": "Lieferung und Montage einer Luft-Wasser-Wärmepumpe",
  "positionen": [ { "menge": 1, "einheit": "Stk", "text": "Leistungsbeschreibung", "ep": 1000.00 } ],
  "mwst_satz": 19,
  "lohnanteil": 400.00
}
```

- `positionen`: `menge` und `ep` (Einzelpreis netto) als Zahl. GP, Summe netto, MwSt. und brutto rechnet das Skript, diese Felder **nicht** selbst setzen.
- `text` je Position: höchstens ca. 150 Zeichen (3 Zeilen). Längere Texte erzeugen eine Warnung.
- Optional: `einleitung`, `hinweise`, `ansprechpartner`, `telefon`. Ohne Angabe gelten die Vorgaben aus `felder.json`.
- `lohnanteil`: Lohnanteil netto für § 35a EStG (Privatkunden). Weglassen, wenn nicht zutreffend.

## Aufmaß – Eingabe

- Kopf: `am_kunde`, `am_bauvorhaben`, `am_auftrag_nr`, `am_datum`, `am_aufgenommen`, Gewerk-Haken `am_gewerk_*`.
- `positionen`: `[{ "bauteil": "…", "rechnung": "2 × 3,50", "menge": 7, "einheit": "m" }]`.
- Vor-Ort-Aufnahme Wärmepumpe: Textfelder `wp_*`, Haken `wp_*` / `foto_*` mit `true`. Siehe `felder.json`.
- `notizen`: Freitext, bis ca. 16 Zeilen.

## Regeln für Agenten (in den System-Prompt übernehmen)

- Nur Feldnamen aus `felder.json` verwenden; unbekannte Felder bricht das Skript ab.
- Preise nur aus dem Katalog oder vom Büro übernehmen, nie schätzen. Fehlen Angaben → Rückfrage, kein Platzhalterpreis.
- Datum im Format `TT.MM.JJJJ`, Beträge als Zahl (Punkt als Dezimaltrenner im JSON).
- Angebote an Kunden immer flach erzeugen und vor dem Versand vom Büro freigeben lassen.
- Ansprache in Angeboten immer mit „Sie“.
