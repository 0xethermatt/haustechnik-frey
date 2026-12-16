#!/usr/bin/env python3
"""Füllt die Frey-Vorlagen (Angebot, Aufmaß) aus einer JSON-Datei.

    python ausfuellen.py angebot daten.json ausgabe.pdf [--offen]
    python ausfuellen.py aufmass daten.json ausgabe.pdf [--offen]

Ohne --offen wird das PDF „flach“ gespeichert (nicht mehr bearbeitbar, für den Versand an Kunden).
Benötigt: pip install pypdf
Aufbau der JSON-Dateien: siehe README.md und beispiele/.
"""
import json
import sys
import textwrap
from pathlib import Path

from pypdf import PdfReader, PdfWriter

HIER = Path(__file__).resolve().parent
VORLAGEN = {'angebot': HIER / 'Frey_Angebot_Vorlage.pdf', 'aufmass': HIER / 'Frey_Aufmass_Vorlage.pdf'}
MAX_POS = {'angebot': 22, 'aufmass': 18}
# Zeichen pro Zeile / Zeilen für mehrzeilige Felder (Helvetica, Feldbreite der Vorlage)
UMBRUCH = {'text': (52, 3), 'empfaenger': (40, 5), 'einleitung': (110, 3), 'hinweise': (118, 7),
           'am_kunde': (44, 5), 'am_bauvorhaben': (44, 2), 'notizen': (110, 16)}


def euro(v):
    s = f'{v:,.2f}'
    return s.replace(',', '#').replace('.', ',').replace('#', '.')


def zahl(v):
    if isinstance(v, (int, float)):
        return float(v)
    return float(str(v).replace('.', '').replace(',', '.'))


def menge_text(v):
    f = zahl(v)
    return str(int(f)) if f == int(f) else euro(f).rstrip('0').rstrip(',')


def umbrechen(feld, wert, warnungen):
    basis = feld.split('_')[0] if feld.startswith('text_') else feld
    if basis not in UMBRUCH:
        return wert
    breite, zeilen = UMBRUCH[basis]
    out = []
    for absatz in str(wert).split('\n'):
        out += textwrap.wrap(absatz, breite) or ['']
    if len(out) > zeilen:
        warnungen.append(f'{feld}: {len(out)} Zeilen, Platz für {zeilen} – Text kürzen')
    return '\n'.join(out)


def angebot_felder(d, warnungen):
    f = {k: v for k, v in d.items() if k not in ('positionen', 'mwst_satz', 'lohnanteil')}
    pos = d.get('positionen', [])
    if len(pos) > MAX_POS['angebot']:
        raise SystemExit(f'Zu viele Positionen ({len(pos)}), maximal {MAX_POS["angebot"]} – Positionen zusammenfassen.')
    netto = 0.0
    for i, p in enumerate(pos, 1):
        menge, ep = zahl(p['menge']), zahl(p['ep'])
        gp = round(menge * ep, 2)
        netto += gp
        f[f'pos_{i}'] = str(p.get('pos', i))
        f[f'menge_{i}'] = menge_text(menge)
        f[f'einheit_{i}'] = p.get('einheit', '')
        f[f'text_{i}'] = p['text']
        f[f'ep_{i}'] = euro(ep)
        f[f'gp_{i}'] = euro(gp)
    for i in range(len(pos) + 1, MAX_POS['angebot'] + 1):
        f[f'pos_{i}'] = ''
    satz = zahl(d.get('mwst_satz', 19))
    mwst = round(netto * satz / 100, 2)
    f['netto'] = euro(netto)
    f['mwst_satz'] = menge_text(satz)
    f['mwst'] = euro(mwst)
    f['brutto'] = euro(netto + mwst)
    if 'lohnanteil' in d and d['lohnanteil'] not in (None, ''):
        f['lohnanteil'] = euro(zahl(d['lohnanteil']))
    return f, {'netto': round(netto, 2), 'mwst': mwst, 'brutto': round(netto + mwst, 2)}


def aufmass_felder(d, warnungen):
    f = {}
    pos = d.get('positionen', [])
    if len(pos) > MAX_POS['aufmass']:
        raise SystemExit(f'Zu viele Aufmaß-Positionen ({len(pos)}), maximal {MAX_POS["aufmass"]}.')
    for k, v in d.items():
        if k == 'positionen':
            continue
        f[k] = v
    for i, p in enumerate(pos, 1):
        f[f'pos_am_{i}'] = str(p.get('pos', i))
        f[f'bauteil_am_{i}'] = p.get('bauteil', '')
        f[f'rechnung_am_{i}'] = p.get('rechnung', '')
        f[f'menge_am_{i}'] = menge_text(p['menge']) if p.get('menge') not in (None, '') else ''
        f[f'einheit_am_{i}'] = p.get('einheit', '')
    for i in range(len(pos) + 1, MAX_POS['aufmass'] + 1):
        f[f'pos_am_{i}'] = ''
    return f, None


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if len(args) != 3 or args[0] not in VORLAGEN:
        raise SystemExit(__doc__)
    art, quelle, ziel = args
    daten = json.loads(Path(quelle).read_text(encoding='utf-8'))
    warnungen = []
    felder, summen = (angebot_felder if art == 'angebot' else aufmass_felder)(daten, warnungen)

    vorlage = PdfReader(str(VORLAGEN[art]))
    bekannt = vorlage.get_fields()
    unbekannt = [k for k in felder if k not in bekannt]
    if unbekannt:
        raise SystemExit('Unbekannte Felder: ' + ', '.join(unbekannt) + ' (siehe felder.json)')

    # Nicht übergebene Felder behalten ihren Vorgabetext (z. B. Einleitung, Hinweise)
    for k, f in bekannt.items():
        if k not in felder and f.get('/FT') == '/Tx' and f.get('/V'):
            felder[k] = str(f['/V'])

    text, haken = {}, {}
    for k, v in felder.items():
        if bekannt[k].get('/FT') == '/Btn':
            haken[k] = '/Yes' if v in (True, 'ja', 'Ja', 1, '/Yes') else '/Off'
        else:
            text[k] = umbrechen(k, '' if v is None else v, warnungen)

    w = PdfWriter(clone_from=vorlage)
    flach = '--offen' not in sys.argv
    for page in w.pages:
        w.update_page_form_field_values(page, {**text, **haken}, auto_regenerate=False, flatten=flach)
    if flach:
        w.remove_annotations(subtypes='/Widget')
        if '/AcroForm' in w._root_object:
            del w._root_object['/AcroForm']
    w.add_metadata({'/Title': f'{"Angebot" if art == "angebot" else "Aufmaß"} {felder.get("angebot_nr") or felder.get("am_auftrag_nr") or ""}'.strip()})
    w.write(ziel)

    print(json.dumps({'datei': ziel, 'summen': summen, 'warnungen': warnungen}, ensure_ascii=False))


if __name__ == '__main__':
    main()
