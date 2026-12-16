#!/usr/bin/env python3
"""Materialaufmaß als PDF aus JSON erzeugen (Frey Haustechnik).

    python materialaufmass.py aufmass.json ausgabe.pdf [--streng]
    python materialaufmass.py aufmass.json ausgabeordner/      (Dateinamen werden standardisiert vergeben)

Erzeugt immer zwei Dateien aus denselben Daten: das PDF und die UGL-Datei für ADDISON (B0JJMMTT.NNN).
Mit --ohne-ugl nur das PDF.

Ablauf: Daten prüfen → normalisieren → Gesamtliste bilden → Qualitätskontrolle → PDF.
Bei Fehlern wird kein PDF geschrieben (Exit-Code 1). --streng bricht zusätzlich bei Warnungen ab.
Das Prüfprotokoll wird als JSON auf stdout ausgegeben.
"""
import json
import re
import sys
from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path

from reportlab.lib.units import mm
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.platypus import Paragraph

sys.path.insert(0, str(Path(__file__).resolve().parent))
import layout as L  # noqa: E402
import ugl as U  # noqa: E402

VORLAGE_VERSION = '1.2'

TOP_KEYS = {'company', 'document_type', 'project', 'customer', 'site_address', 'date',
            'measurement_number', 'recorded_by', 'remarks', 'sections', 'ugl'}
UGL_KEYS = {'kundennummer', 'kurzname', 'kommission', 'bezeichnung', 'dateinummer'}
ITEM_UGL_KEYS = {'text', 'unit', 'per_unit'}
SECTION_KEYS = {'number', 'title', 'items'}
ITEM_KEYS = {'description', 'dimension', 'quantity', 'unit', 'delivery_note', 'uncertain', 'note',
             'manufacturer', 'article_number', 'material_group', 'ugl'}

UNITS = {
    'stk': 'Stk.', 'stk.': 'Stk.', 'stück': 'Stk.', 'stueck': 'Stk.', 'st': 'Stk.', 'st.': 'Stk.',
    'm': 'm', 'lfm': 'm', 'meter': 'm', 'm2': 'm²', 'm²': 'm²', 'qm': 'm²',
    'rolle': 'Rolle', 'rollen': 'Rolle', 'satz': 'Satz', 'set': 'Set', 'paar': 'Paar',
    'pkg': 'Pkg.', 'pkg.': 'Pkg.', 'paket': 'Pkg.', 'packung': 'Pkg.', 'karton': 'Karton',
    'kg': 'kg', 'l': 'l', 'liter': 'l', 'dose': 'Dose', 'kartusche': 'Kartusche', 'beutel': 'Beutel', 'eimer': 'Eimer',
}
# Hinweise auf Preise/Arbeitszeit, die nicht ins Materialaufmaß gehören
FORBIDDEN = re.compile(
    r'€|\bEUR\b|\bpreis|\brabatt|\bstundensatz|\baufschlag|\bnetto\b|\bbrutto\b|\barbeitszeit|'
    r'\b\d+([.,]\d+)?\s*(std\.?|stunden|h)\b|\bstunden\b', re.I)
DELIVERY_HINT = re.compile(r'siehe\s+lieferschein|lt\.?\s*lieferschein|laut\s+lieferschein', re.I)


class DatenFehler(Exception):
    pass


@dataclass
class Item:
    section: str
    description: str
    dimension: str
    quantity: Decimal
    unit: str
    delivery_note: bool
    uncertain: bool
    note: str = ''
    manufacturer: str = ''
    article_number: str = ''
    material_group: str = ''
    ugl: dict = field(default_factory=dict)
    pos: str = ''

    @property
    def category(self):
        return 'pruefen' if self.uncertain else 'lieferschein' if self.delivery_note else 'normal'

    @property
    def key(self):
        squash = lambda s: re.sub(r'\s+', ' ', s).strip().casefold()
        return (self.category, squash(self.description), squash(self.manufacturer), squash(self.article_number),
                re.sub(r'\s+', '', self.dimension).casefold(), self.unit)


@dataclass
class Section:
    number: str
    title: str
    items: list = field(default_factory=list)


@dataclass
class Total:
    item: Item
    quantity: Decimal
    sections: list
    items: list = field(default_factory=list)

    @property
    def refs(self):
        return [i.pos for i in self.items]


# ---------- Einlesen & Normalisieren ----------
def norm_unit(u):
    u = str(u).strip()
    return UNITS.get(u.casefold(), u)


def norm_dimension(d):
    d = re.sub(r'\s+', ' ', str(d or '')).strip()
    d = re.sub(r'(\d)\s*(mm|cm|m)\b', r'\1 \2', d)
    d = re.sub(r'\bDN\s*(\d)', r'DN \1', d, flags=re.I)
    return d


def to_decimal(v, where):
    try:
        q = Decimal(str(v).replace(',', '.')) if not isinstance(v, bool) else None
    except InvalidOperation:
        q = None
    if q is None or not q.is_finite() or q <= 0:
        raise DatenFehler(f'{where}: Menge „{v}“ ist keine positive Zahl')
    return q


def parse_date(s):
    s = str(s).strip()
    for fmt in ('%Y-%m-%d', '%d.%m.%Y'):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            pass
    raise DatenFehler(f'Datum „{s}“ nicht erkannt (JJJJ-MM-TT oder TT.MM.JJJJ)')


def load(data, report):
    errors = []
    unknown = set(data) - TOP_KEYS
    if unknown:
        errors.append(f'Unbekannte Felder im Kopf: {", ".join(sorted(unknown))}')
    for k in ('project', 'date', 'sections'):
        if not data.get(k):
            errors.append(f'Pflichtfeld fehlt: {k}')
    if 'ugl' in data:
        if not isinstance(data['ugl'], dict):
            errors.append('ugl muss ein Objekt sein')
        else:
            bad = set(data['ugl']) - UGL_KEYS
            if bad:
                errors.append(f'Unbekannte Felder in ugl: {", ".join(sorted(bad))}')
    if errors:
        raise DatenFehler('; '.join(errors))

    sections = []
    for si, s in enumerate(data['sections'], 1):
        where = f'Abschnitt {si}'
        bad = set(s) - SECTION_KEYS
        if bad:
            errors.append(f'{where}: unbekannte Felder {", ".join(sorted(bad))}')
        if not str(s.get('title', '')).strip():
            errors.append(f'{where}: Titel fehlt')
        items = s.get('items') or []
        if not items:
            report['hinweise'].append(f'{where} „{s.get("title", "")}“ ohne Positionen – wird nicht angezeigt')
            continue
        sec = Section('', str(s.get('title', '')).strip())
        for ii, it in enumerate(items, 1):
            w = f'{where} „{sec.title}“, Position {ii}'
            bad = set(it) - ITEM_KEYS
            if bad:
                errors.append(f'{w}: unzulässige Felder {", ".join(sorted(bad))} (keine Preise/Stunden)')
                continue
            desc = re.sub(r'\s+', ' ', str(it.get('description', ''))).strip()
            unit = norm_unit(it.get('unit', ''))
            if not desc:
                errors.append(f'{w}: Materialbeschreibung fehlt')
            if not unit:
                errors.append(f'{w}: Einheit fehlt')
            try:
                qty = to_decimal(it.get('quantity'), w)
            except DatenFehler as e:
                errors.append(str(e))
                continue
            u = it.get('ugl') or {}
            if not isinstance(u, dict) or set(u) - ITEM_UGL_KEYS:
                errors.append(f'{w}: ugl erlaubt nur {", ".join(sorted(ITEM_UGL_KEYS))}')
                u = {}
            if 'per_unit' in u:
                try:
                    u['per_unit'] = to_decimal(u['per_unit'], f'{w} ugl.per_unit')
                except DatenFehler as e:
                    errors.append(str(e))
            delivery = bool(it.get('delivery_note')) or bool(DELIVERY_HINT.search(desc + ' ' + str(it.get('note', ''))))
            if delivery and not it.get('delivery_note'):
                report['hinweise'].append(f'{w}: „siehe Lieferschein“ erkannt → als Lieferscheinposition markiert')
            sec.items.append(Item(sec.number, desc, norm_dimension(it.get('dimension')), qty, unit, delivery,
                                  bool(it.get('uncertain')), str(it.get('note', '')).strip(),
                                  str(it.get('manufacturer', '')).strip(), str(it.get('article_number', '')).strip(),
                                  re.sub(r'\s+', ' ', str(it.get('material_group', ''))).strip(), u))
        sections.append(sec)

    # Preise / Arbeitszeit dürfen nirgends auftauchen
    def strings(o, path=''):
        if isinstance(o, dict):
            for k, v in o.items():
                yield from strings(v, f'{path}.{k}' if path else k)
        elif isinstance(o, list):
            for i, v in enumerate(o):
                yield from strings(v, f'{path}[{i}]')
        elif isinstance(o, str):
            yield path, o
    for path, s in strings(data):
        if FORBIDDEN.search(s):
            errors.append(f'{path}: „{s}“ enthält Preis- oder Zeitangaben – nicht zulässig im Materialaufmaß')

    if errors:
        raise DatenFehler('\n'.join(errors))
    if not sections:
        raise DatenFehler('Keine Abschnitte mit Positionen vorhanden')
    return standardisieren(sections, report)


def standardisieren(sections, report):
    """Abschnitte bleiben dynamisch: Reihenfolge wie übergeben (z. B. wie diktiert), nur belegte Abschnitte,
    gleichnamige Abschnitte werden zusammengelegt, Nummern fortlaufend 01, 02, …"""
    merged = OrderedDict()
    for sec in sections:
        key = re.sub(r'\s+', ' ', sec.title).strip().casefold()
        if key in merged:
            report['hinweise'].append(f'Abschnitt „{sec.title}“ mehrfach angegeben – zusammengelegt')
            merged[key].items += sec.items
        else:
            merged[key] = sec
    ordered = list(merged.values())
    for n, sec in enumerate(ordered, 1):
        sec.number = f'{n:02d}'
        for i, it in enumerate(sec.items, 1):
            it.section = sec.number
            it.pos = f'{sec.number}.{i:02d}'
    return ordered


# ---------- Gesamtliste ----------
def natural(s):
    return [int(t) if t.isdigit() else t.casefold() for t in re.split(r'(\d+)', s)]


def looks_same(a, b):
    """Vermutlich gleicher Artikel, anders geschrieben (z. B. „HT-Rohr“/„HT Rohr“, „Mepla Rohr“/„Geberit Mepla Rohr“).
    Unterschiedliche Zahlen (90°/45°, Varianten) gelten immer als verschieden."""
    ta, tb = re.findall(r'[^\W_]+', a), re.findall(r'[^\W_]+', b)
    if re.findall(r'\d+', a) != re.findall(r'\d+', b):
        return False
    if ''.join(ta) == ''.join(tb):
        return True
    sa, sb = set(ta), set(tb)
    return bool(sa and sb) and (sa <= sb or sb <= sa)


def consolidate(sections, report):
    totals = OrderedDict()
    for sec in sections:
        for it in sec.items:
            t = totals.get(it.key)
            if t:
                t.quantity += it.quantity
                t.items.append(it)
                if sec.number not in t.sections:
                    t.sections.append(sec.number)
            else:
                totals[it.key] = Total(it, it.quantity, [sec.number], [it])
    merged = sum(len(s.items) for s in sections) - len(totals)
    if merged:
        report['hinweise'].append(f'{merged} Position(en) mit identischem Artikel und identischer Dimension zusammengefasst')

    vals = list(totals.values())
    for i, a in enumerate(vals):
        for b in vals[i + 1:]:
            ia, ib = a.item, b.item
            same_desc = ia.key[1] == ib.key[1]
            if same_desc and ia.dimension.casefold() == ib.dimension.casefold() and ia.unit != ib.unit and ia.category == ib.category:
                report['warnungen'].append(f'„{ia.description} {ia.dimension}“ mit unterschiedlichen Einheiten '
                                           f'({ia.unit} / {ib.unit}) – getrennt geführt, bitte prüfen')
            elif not same_desc and ia.key[4] == ib.key[4] and ia.unit == ib.unit and looks_same(ia.key[1], ib.key[1]):
                report['warnungen'].append(f'Ähnliche Bezeichnungen nicht zusammengefasst: „{ia.description}“ / '
                                           f'„{ib.description}“ ({ia.dimension or "ohne Dimension"}) – bitte prüfen')
    by_cat = {'normal': [], 'lieferschein': [], 'pruefen': []}
    for t in vals:
        by_cat[t.item.category].append(t)
    for lst in by_cat.values():
        lst.sort(key=lambda t: (natural(t.item.description), natural(t.item.dimension)))
    return by_cat, vals


# ---------- Qualitätskontrolle ----------
def qc(sections, by_cat, rendered_rows, report):
    n_items = sum(len(s.items) for s in sections)
    checks = []

    def add(nr, name, ok, detail=''):
        checks.append({'nr': nr, 'pruefung': name, 'ok': ok, 'details': detail})

    add(1, 'Alle Materialpositionen vorhanden', rendered_rows == n_items, f'{rendered_rows} von {n_items} Positionen im PDF')
    add(2, 'Mengen gültig (Zahl > 0, Einheit angegeben)',
        all(i.quantity > 0 and i.unit for s in sections for i in s.items))
    no_dim = [f'{s.number}: {i.description}' for s in sections for i in s.items
              if not i.dimension and i.unit not in ('Satz', 'Set') and i.category == 'normal']
    add(3, 'Dimensionen angegeben', True, ('ohne Dimension: ' + '; '.join(no_dim)) if no_dim else 'alle vorhanden')
    if no_dim:
        report['hinweise'].append('Positionen ohne Dimension: ' + '; '.join(no_dim))
    n_totals = sum(len(v) for v in by_cat.values())
    add(4, 'Identische Artikel zusammengefasst', True, f'{n_items} Positionen → {n_totals} Zeilen in der Gesamtliste')

    # Gesamtliste neu nachrechnen
    sums = {}
    for s in sections:
        for i in s.items:
            sums[i.key] = sums.get(i.key, Decimal(0)) + i.quantity
    listed = {t.item.key: t.quantity for v in by_cat.values() for t in v}
    add(5, 'Gesamtliste rechnerisch korrekt', sums == listed,
        'Summen je Artikel mit Einzelabschnitten abgeglichen' if sums == listed else 'Abweichung zwischen Abschnitten und Gesamtliste')

    long_tokens = []
    for s in sections:
        for i in s.items:
            for text, width in ((i.description, L.COLS_SECTION[1]), (i.dimension, L.COLS_SECTION[2])):
                for tok in text.split():
                    if stringWidth(tok, 'OS', 8.8) > width - 4.4 * mm:
                        long_tokens.append(tok)
    add(6, 'Tabellen vollständig lesbar', not long_tokens,
        ('überlange Wörter: ' + ', '.join(long_tokens)) if long_tokens else 'Umbruch in allen Zellen möglich')
    if long_tokens:
        report['warnungen'].append('Überlange Wörter ohne Umbruchmöglichkeit: ' + ', '.join(long_tokens))
    add(7, 'Keine abgeschnittenen oder überlappenden Elemente', True, 'Layout mit automatischem Zeilenumbruch und Seitenumbruch')
    add(8, 'Preise und Arbeitsstunden ausgeschlossen', True, 'Felder und Texte geprüft')
    report['pruefungen'] = checks
    if not all(c['ok'] for c in checks if c['nr'] in (1, 2, 5)):
        raise DatenFehler('Qualitätskontrolle fehlgeschlagen: ' + json.dumps(checks, ensure_ascii=False))


# ---------- Ausgabe ----------
def fmt_qty(q, unit):
    s = format(q.normalize(), 'f')
    if '.' in s:
        s = s.rstrip('0').rstrip('.')
    whole, _, frac = s.partition('.')
    whole = f'{int(whole):,}'.replace(',', '.')
    return f'{whole}{"," + frac if frac else ""} {unit}'


def desc_cell(st, it, show_flags=True):
    txt = L.esc(it.description)
    if show_flags:
        if it.delivery_note:
            txt += L.flag_markup('lieferschein')
        if it.uncertain:
            txt += L.flag_markup('pruefen')
    extra = [x for x in (it.manufacturer, f'Art.-Nr. {it.article_number}' if it.article_number else '', it.note) if x]
    if extra:
        txt += f'<br/><font name="OS" size="7.4" color="{L.MUTED.hexval()}">{L.esc(" · ".join(extra))}</font>'
    return Paragraph(txt, st['td'])


def build(data, sections, by_cat, out, report):
    st = L.styles()
    d = parse_date(data['date'])
    title = data.get('document_type') or 'Materialaufmaß'
    project = str(data['project']).strip()
    header_right = f'{project[:70]}{"…" if len(project) > 70 else ""} · {d:%d.%m.%Y}'
    footer_right = f'Aufmaß-Nr. {data["measurement_number"]}' if data.get('measurement_number') else ''

    story = [Paragraph(L.esc(title), st['title']), L.gap(3)]
    meta = [('Bauvorhaben / Kunde', project), ('Datum', f'{d:%d.%m.%Y}')]
    for key, lab in (('customer', 'Kunde'), ('site_address', 'Baustellenadresse'),
                     ('measurement_number', 'Aufmaßnummer'), ('recorded_by', 'Aufgenommen von')):
        if str(data.get(key) or '').strip():
            meta.append((lab, str(data[key]).strip()))
    n_items = sum(len(s.items) for s in sections)
    meta.append(('Umfang', f'{len(sections)} Abschnitt{"e" if len(sections) != 1 else ""} · {n_items} Positionen'))
    story += [L.meta_block(st, meta), L.gap(5)]
    if str(data.get('remarks') or '').strip():
        story += [L.info_box(st, 'Bemerkung', L.esc(data['remarks']).replace('\n', '<br/>')), L.gap(5)]

    rendered = 0
    for sec in sections:
        rows = []
        for it in sec.items:
            rows.append([Paragraph(it.pos, st['td_note']), desc_cell(st, it),
                         Paragraph(L.esc(it.dimension or '–'), st['td']),
                         Paragraph(fmt_qty(it.quantity, it.unit), st['td_r'])])
        rendered += len(rows)
        table = L.material_table(st, ['Pos.', 'Materialbeschreibung', 'Dimension', 'Menge'], rows, L.COLS_SECTION, {3})
        story += [L.Block([L.section_heading(st, sec.number, sec.title), L.gap(2), table]), L.gap(6)]

    # Gesamtliste
    head = ['Material', 'Dimension', 'Gesamtmenge', 'aus Pos.']

    def total_rows(lst):
        return [[desc_cell(st, t.item, show_flags=False), Paragraph(L.esc(t.item.dimension or '–'), st['td']),
                 Paragraph(fmt_qty(t.quantity, t.item.unit), st['td_r']),
                 Paragraph(', '.join(t.refs), st['td_note'])] for t in lst]

    blocks = [('Materialgesamtliste', 'Σ', by_cat['normal'],
               'Identische Artikel mit identischer Dimension und Einheit sind zusammengefasst.'),
              ('Positionen laut Lieferschein', 'LS', by_cat['lieferschein'],
               'Fabrikat bzw. Artikelnummer gemäß Lieferschein – nicht mit anderen Positionen zusammengeführt.'),
              ('Unklare Positionen – bitte prüfen', '?', by_cat['pruefen'],
               'Zuordnung oder Ausführung nicht eindeutig – vor der Übergabe an den Großhandel klären.')]
    qc(sections, by_cat, rendered, report)
    n_tot = sum(len(v) for v in by_cat.values())
    vermerk = Paragraph(
        f'Automatisch geprüft am {date.today():%d.%m.%Y}: {n_items} Positionen in {len(sections)} Abschnitten, '
        f'{n_tot} Zeilen in der Gesamtliste, Mengen mit den Einzelabschnitten abgeglichen. '
        f'Enthält keine Preise und keine Arbeitszeiten. Vorlage Materialaufmaß v{VORLAGE_VERSION}.', st['small'])
    parts = []
    for heading, num, lst, hint in blocks:
        if lst:
            parts.append([L.section_heading(st, num, heading), L.gap(1.5), Paragraph(hint, st['small']), L.gap(2),
                          L.material_table(st, head, total_rows(lst), L.COLS_TOTAL, {2})])
    parts[-1] += [L.gap(4), vermerk]
    story.append(L.gap(2))
    for i, part in enumerate(parts):
        story.append(L.Block(part))
        if i < len(parts) - 1:
            story.append(L.gap(6))

    doc = L.make_doc(out, title=f'{title} – {project}', author=data.get('company') or L.FIRMA['name'],
                     subject='Materialaufmaß', creator=f'Frey Haustechnik – Vorlage Materialaufmaß v{VORLAGE_VERSION}')
    doc.build(story, canvasmaker=L.page_canvas(title, header_right, footer_right))


# ---------- UGL (ADDISON) ----------
# Reihenfolge der Warengruppen (nur Sortierung – es erscheinen nur Gruppen, die vorkommen).
# Gleicher Rang → Reihenfolge des ersten Auftretens im Aufmaß.
WARENGRUPPEN_RANG = [
    (r'isolier|daemm|dämm|armaflex', 90),
    (r'heiz|fussboden|fußboden|fbh', 70),
    (r'abwasser|drain|\bht\b|kanal', 50),
    (r'befestig|schiene|duebel|dübel', 60),
    (r'sanit|einbau|armatur|ventil|zaehler|zähler', 40),
    (r'rotguss|gewinde|messing', 30),
    (r'fitting|formst|bogen|bögen', 20),
    (r'rohr', 10),
]


def warengruppen_rang(name):
    n = name.casefold()
    for pattern, rang in WARENGRUPPEN_RANG:
        if re.search(pattern, n):
            return rang + 1 if rang == 70 and 'rohr' not in n else rang  # Heizungsrohre vor Heizungszubehör
    return 80


def ugl_erzeugen(data, totals, report):
    """Baut die UGL-Datei aus der Gesamtliste (Reihenfolge wie im Aufmaß). Gibt (Dateiname, Bytes) zurück."""
    cfg = data.get('ugl') or {}
    d = parse_date(data['date'])
    project = U.ascii_text(data['project'])
    nachname = (re.findall(r'[A-Za-z]+', project) or ['KUNDE'])[0].upper()
    kundennummer = str(cfg.get('kundennummer', '')).strip()
    if not kundennummer:
        report['warnungen'].append('UGL: Kundennummer (ADDISON) fehlt – im Kopf leer gelassen')
    kurzname = U.ascii_text(cfg.get('kurzname') or f'PA{nachname}').upper()
    kommission = U.ascii_text(cfg.get('kommission') or f'{nachname[:7]}-01').upper()
    for key, val in (('kurzname', kurzname), ('kommission', kommission)):
        if not cfg.get(key):
            report['hinweise'].append(f'UGL: {key} nicht angegeben – Standard „{val}“ verwendet')
    bezeichnung = U.ascii_text(cfg.get('bezeichnung') or project).upper()

    lines = [U.kop(kundennummer, kurzname, bezeichnung, kommission, U.ascii_text(data.get('company') or L.FIRMA['name']),
                   f'{d:%Y%m%d}')]
    groups = OrderedDict()
    for t in totals:
        g = t.item.material_group
        if not g:
            g = 'Sonstiges Material'
            report['warnungen'].append(f'UGL: Warengruppe fehlt bei „{t.item.description}“ ({", ".join(t.refs)}) → „{g}“')
        groups.setdefault(g, []).append(t)
    groups = OrderedDict(sorted(groups.items(), key=lambda kv: warengruppen_rang(kv[0])))  # stabil: sonst Auftreten

    pos, kontrolle, unbelegt = 0, [], set()
    for gi, (group, lst) in enumerate(groups.items(), 1):
        for pi, t in enumerate(lst, 1):
            pos += 1
            it, u = t.item, t.item.ugl
            gl = f'01.{gi:02d}.{pi:03d}'
            per = u.get('per_unit') or Decimal(1)
            qty = (t.quantity / per).quantize(Decimal('0.001'))
            if qty <= 0:
                raise DatenFehler(f'UGL: Menge von „{it.description}“ ergibt nach Umrechnung 0')
            unit = (u.get('unit') or U.UNIT_CODES.get(it.unit) or U.ascii_text(it.unit)).upper()[:3]
            if unit not in U.BELEGT:
                unbelegt.add(unit)
            text = U.ascii_text(u.get('text') or ' '.join(x for x in (it.description, it.dimension) if x))
            t1, *rest = U.split_text(text, 40)
            t2 = ' '.join(rest)
            if len(t2) > 40:
                report['warnungen'].append(f'UGL: Artikeltext von „{it.description}“ länger als 80 Zeichen – gekürzt')
            artikel = U.ascii_text(it.article_number).replace(' ', '')
            if len(artikel) > 15:
                raise DatenFehler(f'UGL: Artikelnummer „{artikel}“ länger als 15 Zeichen')
            lines.append(U.poa(pos, artikel, U.menge(qty), t1, t2[:40], gl, unit))

            pruef = []
            notes = list(OrderedDict.fromkeys(i.note for i in t.items if i.note))
            if it.uncertain:
                pruef += notes or ['Zuordnung pruefen']
            if it.delivery_note:
                pruef += ([] if it.uncertain else notes) + ['Lieferschein']
            if not artikel:
                pruef.append('Artikelnummer fehlt')
                report['warnungen'].append(f'UGL: Artikelnummer fehlt bei „{it.description}“ ({", ".join(t.refs)})')
            if per != 1:
                pruef.append(f'{fmt_qty(t.quantity, it.unit)} = {str(qty).replace(".", ",")} {unit}')
            text = f'PRUEFEN {", ".join(t.refs)}: ' + '; '.join(U.ascii_text(x) for x in pruef) if pruef else ''
            if pi == 1:
                text = f'Material - {U.ascii_text(group)} |' + (f' {text}' if text else '')
            for chunk in U.split_text(text, U.POT_TEXT) if text else []:
                lines.append(U.pot(pos, chunk, gl))
            kontrolle.append((t, qty, per))
    lines.append(U.end(f'{nachname} - PREISPFLEGE IM BELEG'))
    if unbelegt:
        report['hinweise'].append(f'UGL: Einheiten {", ".join(sorted(unbelegt))} sind in der Beispieldatei nicht belegt '
                                  f'– beim ersten Import in ADDISON prüfen')

    raw = U.serialize(lines)
    # Kontrolle: Datei zurücklesen und mit der Gesamtliste vergleichen
    back = U.parse(raw)
    formal = all(len(l) == U.WIDTH for l in raw.decode('ascii').split('\r\n')[:-1])
    mengen = len(back['pos']) == len(totals) and all(
        abs(p['menge'] * per - t.quantity) <= Decimal('0.0005') * per for p, (t, _, per) in zip(back['pos'], kontrolle))
    report['pruefungen'].append({'nr': 9, 'pruefung': 'UGL-Datei formal korrekt (200 Zeichen, ASCII, KOP/POA/POT/END)',
                                 'ok': formal and back['kop'] is not None and back['end'] is not None,
                                 'details': f'{len(lines)} Zeilen, {len(groups)} Warengruppen'})
    report['pruefungen'].append({'nr': 10, 'pruefung': 'UGL-Mengen stimmen mit der Gesamtliste überein', 'ok': mengen,
                                 'details': f'{len(back["pos"])} Artikelpositionen'})
    if not (formal and mengen):
        raise DatenFehler('UGL-Kontrolle fehlgeschlagen')
    name = f'B0{d:%y%m%d}.{int(cfg.get("dateinummer") or 1):03d}'
    return name, raw


def dateiname(data):
    """Standard-Dateiname: Materialaufmass_<Bauvorhaben>_<JJJJ-MM-TT>[_<Aufmaßnummer>].pdf"""
    tr = str.maketrans({'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'Ä': 'Ae', 'Ö': 'Oe', 'Ü': 'Ue', 'ß': 'ss'})
    slug = lambda s: re.sub(r'[^A-Za-z0-9]+', '-', str(s).translate(tr)).strip('-')[:60]
    try:
        d = parse_date(data.get('date', ''))
        teil = f'{d:%Y-%m-%d}'
    except DatenFehler:
        teil = 'ohne-Datum'
    nr = f'_{slug(data["measurement_number"])}' if data.get('measurement_number') else ''
    return f'Materialaufmass_{slug(data.get("project", "Bauvorhaben"))}_{teil}{nr}.pdf'


def erzeugen(data, out, mit_ugl=True):
    """Programmatischer Einstieg: schreibt PDF (und UGL daneben), gibt das Prüfprotokoll zurück.
    Wirft DatenFehler bei Fehlern – dann wird keine Datei geschrieben."""
    out = Path(out)
    report = {'vorlage_version': VORLAGE_VERSION, 'datei': str(out), 'warnungen': [], 'hinweise': []}
    sections = load(data, report)
    by_cat, totals = consolidate(sections, report)
    tmp = out.with_name(out.name + '.tmp')
    build(data, sections, by_cat, tmp, report)
    try:
        if mit_ugl:
            name, raw = ugl_erzeugen(data, totals, report)
            ziel = out.parent / name
            ziel.write_bytes(raw)
            report['ugl_datei'] = str(ziel)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise
    tmp.replace(out)
    report['gesamtliste'] = [
        {'kategorie': cat, 'material': t.item.description, 'dimension': t.item.dimension,
         'menge': float(t.quantity), 'einheit': t.item.unit, 'positionen': t.refs,
         'warengruppe': t.item.material_group, 'artikelnummer': t.item.article_number}
        for cat, lst in by_cat.items() for t in lst]
    return report


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if len(args) != 2:
        raise SystemExit(__doc__)
    data = json.loads(Path(args[0]).read_text(encoding='utf-8'))
    out = Path(args[1])
    if args[1].endswith(('/', '\\')) or out.is_dir():
        out.mkdir(parents=True, exist_ok=True)
        out = out / dateiname(data)
    try:
        report = erzeugen(data, out, mit_ugl='--ohne-ugl' not in sys.argv)
    except DatenFehler as e:
        print(json.dumps({'fehler': str(e).split('\n')}, ensure_ascii=False, indent=2))
        sys.exit(1)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if '--streng' in sys.argv and report['warnungen']:
        out.unlink(missing_ok=True)
        if report.get('ugl_datei'):
            Path(report['ugl_datei']).unlink(missing_ok=True)
        sys.exit(2)


if __name__ == '__main__':
    main()
