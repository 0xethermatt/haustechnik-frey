"""Design der Materialaufmaß-PDFs (Farben, Schriften, Kopf/Fuß, Tabellen).

Nur hier wird das Aussehen festgelegt. materialaufmass.py liefert ausschließlich Inhalte.
"""
import re
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.colors import HexColor
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.platypus import (BaseDocTemplate, Frame, FrameBreak, KeepTogether, PageTemplate, Paragraph, Spacer, Table,
                                TableStyle)

_HERE = Path(__file__).resolve().parent
ASSETS = next(p for p in (_HERE / 'assets', _HERE.parent / 'assets') if (p / 'logo-mark.svg').exists())

# ---------- Grundwerte ----------
PAGE = A4
MARGIN_L = MARGIN_R = 20 * mm
MARGIN_TOP = 34 * mm
MARGIN_BOTTOM = 22 * mm
CONTENT_W = PAGE[0] - MARGIN_L - MARGIN_R

PURPLE = HexColor('#59166C')
DEEP = HexColor('#2D1140')
INK = HexColor('#1E1A22')
MUTED = HexColor('#6B6370')
RULE = HexColor('#CFC6D6')
HEAD_BG = HexColor('#EEE8F2')
ZEBRA = HexColor('#F8F6FA')
FLAG_LS = HexColor('#59166C')
FLAG_CHECK = HexColor('#A4460B')

FIRMA = {
    'name': 'Frey Haustechnik',
    'zeile': 'Haustechnik Andreas Frey · Schammenstraße 19 · 89129 Langenau · Telefon 07345 3286 · info@haustechnik-frey.de',
}

# Spaltenbreiten
COLS_SECTION = [13 * mm, CONTENT_W - 75 * mm, 34 * mm, 28 * mm]
COLS_TOTAL = [CONTENT_W - 88 * mm, 34 * mm, 28 * mm, 26 * mm]
# Blöcke bis KEEP_MAX Höhe bleiben zusammen; größere beginnen auf der laufenden Seite, wenn mind. MIN_START frei ist
KEEP_MAX = 75 * mm
MIN_START = 45 * mm

_fonts_done = False


def register_fonts():
    global _fonts_done
    if _fonts_done:
        return
    for name, file in (('OS', '400'), ('OS-SB', '600'), ('OS-B', '700')):
        pdfmetrics.registerFont(TTFont(name, str(ASSETS / 'fonts' / f'OpenSans-{file}.ttf')))
    pdfmetrics.registerFontFamily('OS', normal='OS', bold='OS-B', italic='OS', boldItalic='OS-B')
    _fonts_done = True


# ---------- Textstile ----------
def styles():
    register_fonts()
    base = dict(fontName='OS', fontSize=8.8, leading=11.4, textColor=INK)
    return {
        'title': ParagraphStyle('title', fontName='OS-B', fontSize=19, leading=23, textColor=DEEP),
        'subtitle': ParagraphStyle('subtitle', fontName='OS', fontSize=8.5, leading=11, textColor=MUTED),
        'meta_label': ParagraphStyle('meta_label', fontName='OS-SB', fontSize=7.2, leading=9, textColor=MUTED),
        'meta_value': ParagraphStyle('meta_value', fontName='OS-SB', fontSize=9.6, leading=12.2, textColor=INK),
        'section': ParagraphStyle('section', fontName='OS-B', fontSize=11.5, leading=14, textColor=DEEP),
        'th': ParagraphStyle('th', fontName='OS-B', fontSize=7.8, leading=10, textColor=DEEP),
        'th_r': ParagraphStyle('th_r', fontName='OS-B', fontSize=7.8, leading=10, textColor=DEEP, alignment=TA_RIGHT),
        'td': ParagraphStyle('td', **base),
        'td_r': ParagraphStyle('td_r', **{**base, 'fontName': 'OS-SB'}, alignment=TA_RIGHT),
        'td_note': ParagraphStyle('td_note', fontName='OS', fontSize=7.4, leading=9.4, textColor=MUTED),
        'small': ParagraphStyle('small', fontName='OS', fontSize=7.6, leading=10, textColor=MUTED),
        'box': ParagraphStyle('box', fontName='OS', fontSize=8.4, leading=11, textColor=INK),
    }


def esc(s):
    return (str(s).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;'))


def flag_markup(kind):
    if kind == 'lieferschein':
        return f'<font name="OS-B" size="6.8" color="{FLAG_LS.hexval()}">  LIEFERSCHEIN</font>'
    if kind == 'pruefen':
        return f'<font name="OS-B" size="6.8" color="{FLAG_CHECK.hexval()}">  PRÜFEN</font>'
    return ''


# ---------- Bausteine ----------
def meta_block(st, rows):
    """rows: Liste (Label, Wert); zweispaltig, leere Werte werden vorher entfernt."""
    cells, line = [], []
    for lab, val in rows:
        line.append([Paragraph(esc(lab), st['meta_label']), Paragraph(esc(val), st['meta_value'])])
        if len(line) == 2:
            cells.append(line)
            line = []
    if line:
        cells.append(line + [''])
    half = CONTENT_W / 2
    t = Table(cells, colWidths=[half, half])
    t.setStyle(TableStyle([
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('LEFTPADDING', (0, 0), (-1, -1), 0), ('RIGHTPADDING', (0, 0), (-1, -1), 6 * mm),
        ('TOPPADDING', (0, 0), (-1, -1), 2.2 * mm), ('BOTTOMPADDING', (0, 0), (-1, -1), 2.2 * mm),
        ('LINEBELOW', (0, 0), (-1, -1), 0.5, RULE),
    ]))
    return t


def section_heading(st, number, title):
    num = Paragraph(f'<font color="#FFFFFF">{esc(number)}</font>',
                    ParagraphStyle('n', fontName='OS-B', fontSize=9.5, leading=12, alignment=1))
    t = Table([[num, Paragraph(esc(title), st['section'])]], colWidths=[10 * mm, CONTENT_W - 10 * mm])
    t.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (0, 0), PURPLE),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('LEFTPADDING', (0, 0), (0, 0), 0), ('RIGHTPADDING', (0, 0), (0, 0), 0),
        ('LEFTPADDING', (1, 0), (1, 0), 3 * mm),
        ('TOPPADDING', (0, 0), (-1, -1), 1.3 * mm), ('BOTTOMPADDING', (0, 0), (-1, -1), 1.5 * mm),
        ('LINEBELOW', (1, 0), (1, 0), 0.8, PURPLE),
    ]))
    return t


def material_table(st, header, rows, col_widths, right_cols):
    """header: Liste Spaltentitel; rows: Liste von Zellen (Paragraph). Kopf wiederholt sich bei Seitenumbruch."""
    head = [Paragraph(esc(h), st['th_r'] if i in right_cols else st['th']) for i, h in enumerate(header)]
    t = Table([head] + rows, colWidths=col_widths, repeatRows=1, splitByRow=1)
    cmds = [
        ('BACKGROUND', (0, 0), (-1, 0), HEAD_BG),
        ('LINEBELOW', (0, 0), (-1, 0), 0.9, PURPLE),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('LEFTPADDING', (0, 0), (-1, -1), 2.2 * mm), ('RIGHTPADDING', (0, 0), (-1, -1), 2.2 * mm),
        ('TOPPADDING', (0, 0), (-1, -1), 1.6 * mm), ('BOTTOMPADDING', (0, 0), (-1, -1), 1.8 * mm),
        ('LINEBELOW', (0, 1), (-1, -1), 0.4, RULE),
    ]
    for r in range(1, len(rows) + 1):
        if r % 2 == 0:
            cmds.append(('BACKGROUND', (0, r), (-1, r), ZEBRA))
    t.setStyle(TableStyle(cmds))
    return t


def info_box(st, title, text):
    t = Table([[Paragraph(f'<font name="OS-B" color="{DEEP.hexval()}">{esc(title)}</font><br/>{text}', st['box'])]],
              colWidths=[CONTENT_W])
    t.setStyle(TableStyle([
        ('BOX', (0, 0), (-1, -1), 0.6, RULE), ('BACKGROUND', (0, 0), (-1, -1), ZEBRA),
        ('LEFTPADDING', (0, 0), (-1, -1), 3.5 * mm), ('RIGHTPADDING', (0, 0), (-1, -1), 3.5 * mm),
        ('TOPPADDING', (0, 0), (-1, -1), 2.5 * mm), ('BOTTOMPADDING', (0, 0), (-1, -1), 3 * mm),
    ]))
    return t


def gap(h_mm):
    return Spacer(1, h_mm * mm)


# ---------- Logo ----------
def _mark():
    svg = (ASSETS / 'logo-mark.svg').read_text()
    vb = [float(v) for v in re.search(r'viewBox="([^"]+)"', svg).group(1).split()]
    return vb, re.findall(r'<path fill="(#\w+)" fill-rule="evenodd" d="([^"]+)"', svg)


def draw_mark(c, x, y_top, height):
    (vx, vy, vw, vh), paths = _mark()
    s = height / vh
    c.saveState()
    c.translate(x, y_top)
    c.scale(s, -s)
    c.translate(-vx, -vy)
    for fill, d in paths:
        p = c.beginPath()
        toks = re.findall(r'[MLCZ]|-?\d*\.?\d+', d)
        i, cmd = 0, None
        while i < len(toks):
            t = toks[i]
            if t in 'MLCZ':
                cmd = t
                i += 1
                if t == 'Z':
                    p.close()
                continue
            n = [float(v) for v in toks[i:i + (6 if cmd == 'C' else 2)]]
            {'M': p.moveTo, 'L': p.lineTo, 'C': p.curveTo}[cmd](*n)
            if cmd == 'M':
                cmd = 'L'
            i += len(n)
        c.setFillColor(HexColor(fill))
        c.drawPath(p, stroke=0, fill=1)
    c.restoreState()
    return height * vw / vh


# ---------- Dokument ----------
class Block(KeepTogether):
    """Überschrift + Tabelle: kleine Blöcke nie getrennt, große ohne Leerseiten fortlaufend (Kopfzeile wiederholt sich)."""

    def split(self, aW, aH):
        if getattr(self, '_wrapInfo', None) != (aW, aH):
            self.wrap(aW, aH)
        content = self._content[:]
        if self._H > aH and (self._H <= KEEP_MAX or aH < MIN_START):
            content.insert(0, FrameBreak())
        return content


def make_doc(out, **meta):
    """A4-Dokument mit einem Satzspiegel ohne Innenabstand (Tabellen schließen bündig ab)."""
    doc = BaseDocTemplate(str(out), pagesize=PAGE, leftMargin=MARGIN_L, rightMargin=MARGIN_R,
                          topMargin=MARGIN_TOP, bottomMargin=MARGIN_BOTTOM, **meta)
    frame = Frame(MARGIN_L, MARGIN_BOTTOM, CONTENT_W, PAGE[1] - MARGIN_TOP - MARGIN_BOTTOM,
                  leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0, id='inhalt')
    doc.addPageTemplates([PageTemplate(id='seite', frames=[frame])])
    return doc


# ---------- Kopf- und Fußzeile (mit „Seite x von y“) ----------
def page_canvas(doc_title, header_right, footer_right):
    """Erzeugt eine Canvas-Klasse, die Kopf/Fuß auf jede Seite zeichnet."""

    class PageCanvas(canvas.Canvas):
        def __init__(self, *a, **k):
            super().__init__(*a, **k)
            self._pages = []

        def showPage(self):
            self._pages.append(dict(self.__dict__))
            self._startPage()

        def save(self):
            total = len(self._pages)
            for state in self._pages:
                self.__dict__.update(state)
                self._decorate(total)
                super().showPage()
            super().save()

        def _decorate(self, total):
            register_fonts()
            w, h = PAGE
            top = h - 12 * mm
            mw = draw_mark(self, MARGIN_L, top, 12 * mm)
            self.setFillColor(DEEP)
            self.setFont('OS-B', 12.5)
            self.drawString(MARGIN_L + mw + 3 * mm, top - 6.4 * mm, 'FREY HAUSTECHNIK')
            self.setFillColor(MUTED)
            self.setFont('OS', 7.3)
            self.drawString(MARGIN_L + mw + 3 * mm, top - 10.4 * mm, 'Meisterbetrieb Sanitär · Heizung · Klima')
            self.setFillColor(PURPLE)
            self.setFont('OS-B', 10.5)
            self.drawRightString(w - MARGIN_R, top - 5.4 * mm, doc_title.upper())
            self.setFillColor(MUTED)
            self.setFont('OS', 7.6)
            self.drawRightString(w - MARGIN_R, top - 9.6 * mm, header_right)
            self.setStrokeColor(PURPLE)
            self.setLineWidth(0.9)
            self.line(MARGIN_L, h - 27 * mm, w - MARGIN_R, h - 27 * mm)

            self.setStrokeColor(RULE)
            self.setLineWidth(0.5)
            self.line(MARGIN_L, 15 * mm, w - MARGIN_R, 15 * mm)
            self.setFont('OS', 6.8)
            self.setFillColor(MUTED)
            self.drawString(MARGIN_L, 11 * mm, FIRMA['zeile'])
            self.drawString(MARGIN_L, 7.8 * mm, 'Internes Dokument – Materialaufmaß, keine Rechnung und kein Angebot.')
            self.setFont('OS-SB', 7.2)
            self.setFillColor(INK)
            self.drawRightString(w - MARGIN_R, 11 * mm, f'Seite {self._pageNumber} von {total}')
            if footer_right:
                self.setFont('OS', 6.8)
                self.setFillColor(MUTED)
                self.drawRightString(w - MARGIN_R, 7.8 * mm, footer_right)

    return PageCanvas
