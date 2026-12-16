"""UGL-Export (Import in ADDISON) für Materialaufmaße – Format wie B0261204.002 (Schlingmann).

Satzaufbau (feste Breite 200 Zeichen, ASCII, CRLF):
  KOP  1-3 Satzart · 14-23 Kundennummer · 24-38 Kurzname · 41-90 Bezeichnung · 91-105 Kommission ·
       106-113 „00000000“ · 114-116 Währung · 117-121 Version · 122-161 Firma · 162-169 Datum JJJJMMTT
  POA  1-3 Satzart · 4-13 Position · 14-23 Position · 24-38 Artikelnummer · 39-49 Menge (3 Nachkommastellen) ·
       50-89 Text 1 · 90-129 Text 2 · 163-171 Gliederung · 182 „H“ · 184-186 Einheit
  POT  1-3 Satzart · 4-13 / 14-23 Position (wie POA) · 24-162 Text · 163-171 Gliederung
  END  1-3 Satzart · 4-… Text
Die Gliederung ist dynamisch: 01.<Warengruppe>.<laufende Nr.>, nur Warengruppen, die vorkommen.
"""
import re
import unicodedata
from decimal import ROUND_HALF_UP, Decimal

WIDTH = 200
POT_TEXT = 139  # Spalten 24-162

# Mengeneinheiten: M, ST, RO sind aus der Beispieldatei belegt, die übrigen beim ersten Import prüfen.
UNIT_CODES = {'m': 'M', 'Stk.': 'ST', 'Rolle': 'RO', 'm²': 'M2', 'Satz': 'SA', 'Set': 'SET', 'Paar': 'PA',
              'Pkg.': 'PAK', 'kg': 'KG', 'l': 'L', 'Karton': 'KAR', 'Dose': 'DOS', 'Kartusche': 'KTU',
              'Beutel': 'BTL', 'Eimer': 'EIM'}
BELEGT = {'M', 'ST', 'RO'}

_TR = {'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'Ä': 'Ae', 'Ö': 'Oe', 'Ü': 'Ue', 'ß': 'ss', '°': ' Grad', '–': '-', '—': '-',
       '×': 'x', '²': '2', '³': '3', 'Ø': 'D', 'ø': 'D', '„': '"', '“': '"', '”': '"', '‘': "'", '’': "'", '½': '1/2',
       '¾': '3/4', '¼': '1/4', '…': '...', '€': 'EUR'}


def ascii_text(s):
    s = ''.join(_TR.get(ch, ch) for ch in str(s))
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode('ascii')
    return re.sub(r'\s+', ' ', s).strip()


def _field(s, width, align='left'):
    s = str(s)[:width]
    return s.rjust(width) if align == 'right' else s.ljust(width)


def _record(parts):
    """parts: Liste (Startspalte 1-basiert, Wert, Breite[, Ausrichtung])"""
    line = [' '] * WIDTH
    for p in parts:
        start, value, width = p[0], p[1], p[2]
        val = _field(value, width, p[3] if len(p) > 3 else 'left')
        line[start - 1:start - 1 + width] = list(val)
    out = ''.join(line)
    assert len(out) == WIDTH and out.isascii(), out
    return out


def kop(kundennummer, kurzname, bezeichnung, kommission, firma, datum, waehrung='EUR', version='04.00'):
    return _record([(1, 'KOP', 3), (14, kundennummer, 10), (24, kurzname, 15), (41, bezeichnung, 50),
                    (91, kommission, 15), (106, '00000000', 8), (114, waehrung, 3), (117, version, 5),
                    (122, firma, 40), (162, datum, 8)])


def menge(q):
    n = int((Decimal(q) * 1000).quantize(Decimal(1), rounding=ROUND_HALF_UP))
    if n <= 0 or n > 99999999999:
        raise ValueError(f'Menge {q} nicht im UGL-Format darstellbar')
    return f'{n:011d}'


def poa(pos, artikel, qty_field, text1, text2, gliederung, einheit):
    return _record([(1, 'POA', 3), (4, f'{pos:010d}', 10), (14, f'{pos:010d}', 10), (24, artikel, 15),
                    (39, qty_field, 11), (50, text1, 40), (90, text2, 40), (163, gliederung, 9), (182, 'H', 1),
                    (184, einheit, 3)])


def pot(pos, text, gliederung):
    return _record([(1, 'POT', 3), (4, f'{pos:010d}', 10), (14, f'{pos:010d}', 10), (24, text, POT_TEXT),
                    (163, gliederung, 9)])


def end(text):
    return _record([(1, 'END', 3), (4, text, WIDTH - 3)])


def split_text(s, width):
    """Wortweise auf Zeilen der Breite width aufteilen (nichts abschneiden)."""
    words, lines, cur = s.split(' '), [], ''
    for w in words:
        while len(w) > width:
            if cur:
                lines.append(cur)
                cur = ''
            lines.append(w[:width])
            w = w[width:]
        if not cur:
            cur = w
        elif len(cur) + 1 + len(w) <= width:
            cur += ' ' + w
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines or ['']


def serialize(lines):
    return ('\r\n'.join(lines) + '\r\n').encode('ascii')


def parse(raw):
    """Liest eine UGL-Datei (für Tests und Kontrolle)."""
    lines = raw.decode('ascii').split('\r\n')
    if lines and lines[-1] == '':
        lines.pop()
    out = {'kop': None, 'pos': [], 'end': None}
    for l in lines:
        t = l[:3]
        if t == 'KOP':
            out['kop'] = {'kundennummer': l[13:23].strip(), 'kurzname': l[23:38].strip(), 'bezeichnung': l[40:90].strip(),
                          'kommission': l[90:105].strip(), 'waehrung': l[113:116], 'version': l[116:121],
                          'firma': l[121:161].strip(), 'datum': l[161:169]}
        elif t == 'POA':
            out['pos'].append({'pos': int(l[3:13]), 'artikel': l[23:38].strip(), 'menge': Decimal(int(l[38:49])) / 1000,
                               'text1': l[49:89].rstrip(), 'text2': l[89:129].rstrip(), 'gliederung': l[162:171],
                               'einheit': l[183:186].strip(), 'texte': []})
        elif t == 'POT':
            out['pos'][-1]['texte'].append(l[23:162].rstrip())
        elif t == 'END':
            out['end'] = l[3:].rstrip()
    return out
