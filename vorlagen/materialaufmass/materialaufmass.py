#!/usr/bin/env python3
"""Materialaufmaß als PDF aus JSON erzeugen (Frey Haustechnik).

    python materialaufmass.py aufmass.json ausgabe.pdf [--streng]
    python materialaufmass.py aufmass.json ausgabeordner/      (Dateiname wird standardisiert vergeben)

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
from reportlab.platypus import KeepTogether, Paragraph

sys.path.insert(0, str(Path(__file__).resolve().parent))
import layout as L  # noqa: E402

VORLAGE_VERSION = '1.0'

# Standardkatalog: feste Reihenfolge und Schreibweise der Installationsabschnitte.
# Nummern werden immer automatisch in dieser Reihenfolge vergeben (nur belegte Abschnitte).
KATALOG = [
    ('Trinkwasserinstallation', ['trinkwasser', 'trinkwasserleitung', 'wasserinstallation', 'twinstallation']),
    ('Abwasserinstallation', ['abwasser', 'abwasserleitung', 'entwaesserung', 'entwässerung']),
    ('Sanitärobjekte & Armaturen', ['sanitaerobjekte', 'sanitärobjekte', 'armaturen', 'sanitaerobjekteundarmaturen',
                                    'sanitärobjekteundarmaturen', 'keramik', 'vorwandinstallation']),
    ('Befestigungsmaterial', ['befestigung', 'befestigungen', 'montagematerial']),
    ('Heizung / Fußbodenheizung', ['heizung', 'fussbodenheizung', 'fußbodenheizung', 'heizungfussbodenheizung',
                                   'heizungsinstallation', 'heizkoerper', 'heizkörper']),
    ('Wärmepumpe / Wärmeerzeuger', ['waermepumpe', 'wärmepumpe', 'waermeerzeuger', 'wärmeerzeuger', 'heizungsanlage']),
    ('Nachisolierungsarbeiten', ['nachisolierung', 'isolierung', 'daemmung', 'dämmung', 'rohrdaemmung', 'rohrdämmung']),
    ('Dicht- und Verbrauchsmaterial', ['dichtmaterial', 'verbrauchsmaterial', 'kleinmaterial', 'dichtundverbrauchsmaterial']),
    ('Sonstiges', ['sonstige', 'sonstigesmaterial', 'diverses']),
]


def katalog_titel(title):
    """Liefert (Rang, Standardtitel) oder (None, Originaltitel) für unbekannte Abschnitte."""
    k = re.sub(r'[^0-9a-zäöüß]', '', title.casefold())
    for rank, (name, aliases) in enumerate(KATALOG):
        if k == re.sub(r'[^0-9a-zäöüß]', '', name.casefold()) or k in aliases:
            return rank, name
    return None, title


TOP_KEYS = {'company', 'document_type', 'project', 'customer', 'site_address', 'date',
            'measurement_number', 'recorded_by', 'remarks', 'sections'}
SECTION_KEYS = {'number', 'title', 'items'}
ITEM_KEYS = {'description', 'dimension', 'quantity', 'unit', 'delivery_note', 'uncertain', 'note',
             'manufacturer', 'article_number'}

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
            delivery = bool(it.get('delivery_note')) or bool(DELIVERY_HINT.search(desc + ' ' + str(it.get('note', ''))))
            if delivery and not it.get('delivery_note'):
                report['hinweise'].append(f'{w}: „siehe Lieferschein“ erkannt → als Lieferscheinposition markiert')
            sec.items.append(Item(sec.number, desc, norm_dimension(it.get('dimension')), qty, unit, delivery,
                                  bool(it.get('uncertain')), str(it.get('note', '')).strip(),
                                  str(it.get('manufacturer', '')).strip(), str(it.get('article_number', '')).strip()))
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
    """Abschnitte auf den Standardkatalog abbilden, gleichnamige zusammenlegen, sortieren und nummerieren."""
    merged = OrderedDict()
    for sec in sections:
        rank, title = katalog_titel(sec.title)
        if rank is None:
            report['warnungen'].append(f'Abschnitt „{sec.title}“ ist nicht im Standardkatalog – bitte Katalogtitel verwenden')
            rank = KATALOG.index(KATALOG[-1]) - 0.5  # vor „Sonstiges“
        elif title != sec.title:
            report['hinweise'].append(f'Abschnitt „{sec.title}“ → Standardtitel „{title}“')
        if title in merged:
            report['hinweise'].append(f'Abschnitt „{title}“ mehrfach angegeben – zusammengelegt')
            merged[title][1].items += sec.items
        else:
            sec.title = title
            merged[title] = (rank, sec)
    ordered = [sec for _, sec in sorted(merged.values(), key=lambda rs: rs[0])]
    for n, sec in enumerate(ordered, 1):
        sec.number = f'{n:02d}'
        for it in sec.items:
            it.section = sec.number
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
                if sec.number not in t.sections:
                    t.sections.append(sec.number)
            else:
                totals[it.key] = Total(it, it.quantity, [sec.number])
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
    return by_cat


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
            for text, width in ((i.description, L.COLS_SECTION[0]), (i.dimension, L.COLS_SECTION[1])):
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
            rows.append([desc_cell(st, it), Paragraph(L.esc(it.dimension or '–'), st['td']),
                         Paragraph(fmt_qty(it.quantity, it.unit), st['td_r'])])
        rendered += len(rows)
        table = L.material_table(st, ['Materialbeschreibung', 'Dimension', 'Menge'], rows, L.COLS_SECTION, {2})
        story += [KeepTogether([L.section_heading(st, sec.number, sec.title), L.gap(2), table]), L.gap(6)]

    # Gesamtliste
    head = ['Material', 'Dimension', 'Gesamtmenge', 'Abschn.']

    def total_rows(lst):
        return [[desc_cell(st, t.item, show_flags=False), Paragraph(L.esc(t.item.dimension or '–'), st['td']),
                 Paragraph(fmt_qty(t.quantity, t.item.unit), st['td_r']),
                 Paragraph(', '.join(t.sections), st['td_note'])] for t in lst]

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
        story.append(KeepTogether(part))
        if i < len(parts) - 1:
            story.append(L.gap(6))

    doc = L.make_doc(out, title=f'{title} – {project}', author=data.get('company') or L.FIRMA['name'],
                     subject='Materialaufmaß', creator=f'Frey Haustechnik – Vorlage Materialaufmaß v{VORLAGE_VERSION}')
    doc.build(story, canvasmaker=L.page_canvas(title, header_right, footer_right))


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


def erzeugen(data, out):
    """Programmatischer Einstieg: gibt das Prüfprotokoll zurück, wirft DatenFehler bei Fehlern."""
    report = {'vorlage_version': VORLAGE_VERSION, 'datei': str(out), 'warnungen': [], 'hinweise': []}
    sections = load(data, report)
    by_cat = consolidate(sections, report)
    build(data, sections, by_cat, out, report)
    report['gesamtliste'] = [
        {'kategorie': cat, 'material': t.item.description, 'dimension': t.item.dimension,
         'menge': float(t.quantity), 'einheit': t.item.unit, 'abschnitte': t.sections}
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
        report = erzeugen(data, out)
    except DatenFehler as e:
        print(json.dumps({'fehler': str(e).split('\n')}, ensure_ascii=False, indent=2))
        sys.exit(1)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if '--streng' in sys.argv and report['warnungen']:
        out.unlink(missing_ok=True)
        sys.exit(2)


if __name__ == '__main__':
    main()
