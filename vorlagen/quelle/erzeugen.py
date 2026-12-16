"""Erzeugt ausfüllbare PDF-Vorlagen (Angebot, Aufmaß) im Haustechnik-Frey-Design."""
import re
import sys
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

FONTS = Path(sys.argv[1])
MARK_SVG = Path(sys.argv[2])
OUT = Path(sys.argv[3])

pdfmetrics.registerFont(TTFont('OS', str(FONTS / 'OpenSans-400.ttf')))
pdfmetrics.registerFont(TTFont('OS-SB', str(FONTS / 'OpenSans-600.ttf')))
pdfmetrics.registerFont(TTFont('OS-B', str(FONTS / 'OpenSans-700.ttf')))

W, H = A4
LEFT, RIGHT = 25 * mm, W - 20 * mm
CW = RIGHT - LEFT

PURPLE = HexColor('#59166C')
DEEP = HexColor('#2D1140')
INK = HexColor('#1F1A24')
MUTED = HexColor('#6E6475')
LINE = HexColor('#D8CCE0')
TINT = HexColor('#F5F0F8')
FIELD_BG = HexColor('#FBF9FC')
STRIPE = ['#59166C', '#E9A600', '#00BD4C', '#6F1F3C', '#646CC1']

FIRMA = {
    'name': 'Haustechnik Andreas Frey',
    'strasse': 'Schammenstraße 19',
    'ort': '89129 Langenau',
    'tel': '07345 3286',
    'mail': 'info@haustechnik-frey.de',
    'web': 'haustechnik-frey.de',
    'zusatz': 'Meisterbetrieb für Sanitär-, Heizungs- und Klimatechnik',
    'kammer': 'Handwerkskammer Ulm',
}


# ---------- Logo (exakte Vektorpfade aus logo-mark.svg) ----------
def _mark_paths():
    svg = MARK_SVG.read_text()
    vb = [float(v) for v in re.search(r'viewBox="([^"]+)"', svg).group(1).split()]
    return vb, re.findall(r'<path fill="(#\w+)" fill-rule="evenodd" d="([^"]+)"', svg)


MARK_VB, MARK_PATHS = _mark_paths()


def draw_mark(c, x, y_top, height):
    """Zeichnet das Hauszeichen; x/y_top in Punkten (y_top = Oberkante, PDF-Koordinaten)."""
    vx, vy, vw, vh = MARK_VB
    s = height / vh
    c.saveState()
    c.translate(x, y_top)
    c.scale(s, -s)
    c.translate(-vx, -vy)
    for fill, d in MARK_PATHS:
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
            if cmd == 'M':
                p.moveTo(*n)
                cmd = 'L'
            elif cmd == 'L':
                p.lineTo(*n)
            elif cmd == 'C':
                p.curveTo(*n)
            i += len(n)
        c.setFillColor(HexColor(fill))
        c.drawPath(p, stroke=0, fill=1, fillMode=0)
    c.restoreState()
    return height * vw / vh


# ---------- Helfer (alle y-Angaben in mm von oben) ----------
def Y(top_mm, h_mm=0):
    return H - (top_mm + h_mm) * mm


def text(c, x_mm, top_mm, s, font='OS', size=9, color=INK, align='left'):
    c.setFont(font, size)
    c.setFillColor(color)
    y = Y(top_mm) - size * 0.8
    x = x_mm * mm
    if align == 'right':
        c.drawRightString(x, y, s)
    elif align == 'center':
        c.drawCentredString(x, y, s)
    else:
        c.drawString(x, y, s)


def field(c, name, x_mm, top_mm, w_mm, h_mm, value='', multiline=False, size=9,
          tooltip=None, align=0, box=True, bold=False):
    if box:
        c.setFillColor(FIELD_BG)
        c.setStrokeColor(LINE)
        c.setLineWidth(0.6)
        c.roundRect(x_mm * mm, Y(top_mm, h_mm), w_mm * mm, h_mm * mm, 1.2 * mm, stroke=1, fill=1)
    flags = 'multiline doNotSpellCheck' if multiline else 'doNotSpellCheck'
    c.acroForm.textfield(
        name=name, tooltip=tooltip or name, value=value,
        x=x_mm * mm + 0.6, y=Y(top_mm, h_mm) + 0.6,
        width=w_mm * mm - 1.2, height=h_mm * mm - 1.2,
        fontName='Helvetica-Bold' if bold else 'Helvetica', fontSize=size,
        borderWidth=0, borderColor=None, fillColor=None, textColor=INK,
        fieldFlags=flags, forceBorder=False, maxlen=None,
        annotationFlags='print',
    )
    if align:
        ALIGN[name] = align


ALIGN = {}


def checkbox(c, name, x_mm, top_mm, label, size_mm=3.6, font_size=8.5):
    c.acroForm.checkbox(
        name=name, tooltip=label, x=x_mm * mm, y=Y(top_mm, size_mm), size=size_mm * mm,
        buttonStyle='check', borderColor=PURPLE, fillColor=colors.white, textColor=PURPLE,
        borderWidth=0.8, forceBorder=True, annotationFlags='print',
    )
    text(c, x_mm + size_mm + 1.5, top_mm + (size_mm - font_size * 0.3528) / 2 - 0.35, label, size=font_size)
    c.setFont('OS', font_size)
    return x_mm + size_mm + 1.5 + c.stringWidth(label, 'OS', font_size) / mm + 4.5


def label(c, x_mm, top_mm, s, size=7.2):
    text(c, x_mm, top_mm, s.upper() if False else s, font='OS-SB', size=size, color=MUTED)


def section(c, top_mm, title, x_mm=25, w_mm=None):
    w_mm = w_mm or (CW / mm)
    c.setFillColor(PURPLE)
    c.rect(x_mm * mm, Y(top_mm, 5.2), 1.2 * mm, 5.2 * mm, stroke=0, fill=1)
    text(c, x_mm + 3, top_mm + 0.35, title, font='OS-B', size=10.5, color=DEEP)
    c.setStrokeColor(LINE)
    c.setLineWidth(0.5)
    c.line((x_mm + 3) * mm + c.stringWidth(title, 'OS-B', 10.5) + 3 * mm, Y(top_mm + 2.6),
           (x_mm + w_mm) * mm, Y(top_mm + 2.6))


# ---------- Seitenrahmen ----------
def stripe(c):
    seg = W / len(STRIPE)
    for i, col in enumerate(STRIPE):
        c.setFillColor(HexColor(col))
        c.rect(i * seg, H - 2.2 * mm, seg + 0.5, 2.2 * mm, stroke=0, fill=1)


def letterhead(c, compact=False):
    stripe(c)
    top = 11 if not compact else 9
    mh = 17 if not compact else 11
    mw = draw_mark(c, LEFT, Y(top), mh * mm)
    tx = LEFT + mw + 3.5 * mm
    if compact:
        text(c, tx / mm, top + 0.6, 'HAUSTECHNIK', font='OS-SB', size=6.5, color=MUTED)
        text(c, tx / mm, top + 3.2, 'Frey', font='OS-B', size=15, color=DEEP)
    else:
        c.setFont('OS-SB', 7.5)
        c.setFillColor(MUTED)
        c.drawString(tx, Y(top + 3.2), 'H A U S T E C H N I K')
        text(c, tx / mm, top + 4.0, 'Frey', font='OS-B', size=27, color=DEEP)
        text(c, tx / mm, top + 14.3, 'Heizung · Sanitär · Wärmepumpen · Solar · Bad', font='OS', size=7.5, color=PURPLE)
        lines = [FIRMA['strasse'] + ' · ' + FIRMA['ort'], 'Telefon ' + FIRMA['tel'], FIRMA['mail'], FIRMA['web']]
        for i, s in enumerate(lines):
            text(c, RIGHT / mm, top + 1.2 + i * 4.1, s, size=8, color=INK if i else INK, align='right',
                 font='OS-SB' if i == 1 else 'OS')


def footer(c, page, pages, doc_title):
    c.setStrokeColor(LINE)
    c.setLineWidth(0.5)
    c.line(LEFT, Y(276), RIGHT, Y(276))
    cols = [
        [FIRMA['name'], FIRMA['strasse'], FIRMA['ort']],
        ['Telefon ' + FIRMA['tel'], FIRMA['mail'], FIRMA['web']],
        ['Meisterbetrieb SHK', 'Inhaber: Andreas Frey', FIRMA['kammer']],
    ]
    xs = [25, 75, 118]
    for x, col in zip(xs, cols):
        for i, s in enumerate(col):
            text(c, x, 278 + i * 3.5, s, font='OS-SB' if i == 0 else 'OS', size=6.8, color=MUTED)
    text(c, RIGHT / mm, 285, f'{doc_title} · Seite {page} von {pages}', size=6.8, color=MUTED, align='right')


def fold_marks(c):
    c.setStrokeColor(HexColor('#B9AFC0'))
    c.setLineWidth(0.4)
    for top, l in ((105, 4), (148.5, 6), (210, 4)):
        c.line(3 * mm, Y(top), (3 + l) * mm, Y(top))


# ---------- ANGEBOT ----------
COLS = [('Pos.', 11), ('Menge', 16), ('Einheit', 14), ('Bezeichnung / Leistung', 74), ('EP netto €', 25), ('GP netto €', 25)]


def table_head(c, top):
    c.setFillColor(PURPLE)
    c.roundRect(LEFT, Y(top, 7), CW, 7 * mm, 1.2 * mm, stroke=0, fill=1)
    x = 25
    for i, (t, w) in enumerate(COLS):
        right = i in (1, 4, 5)
        if right:
            text(c, x + w - 1.8, top + 1.8, t, font='OS-B', size=7.8, color=colors.white, align='right')
        else:
            text(c, x + 1.8, top + 1.8, t, font='OS-B', size=7.8, color=colors.white)
        x += w


def table_rows(c, top, first, count, row_h=11.5):
    for r in range(count):
        n = first + r
        t = top + r * row_h
        if r % 2 == 0:
            c.setFillColor(TINT)
            c.rect(LEFT, Y(t, row_h), CW, row_h * mm, stroke=0, fill=1)
        c.setStrokeColor(LINE)
        c.setLineWidth(0.4)
        c.line(LEFT, Y(t + row_h), RIGHT, Y(t + row_h))
        x = 25
        for i, (_, w) in enumerate(COLS):
            name = ['pos', 'menge', 'einheit', 'text', 'ep', 'gp'][i] + f'_{n}'
            multiline = i == 3
            fh = row_h - 1.6 if multiline else 5.6
            ft = t + 0.8 if multiline else t + 1.0
            field(c, name, x + 0.5, ft, w - 1, fh, multiline=multiline, size=8.2 if multiline else 8.6,
                  box=False, align=2 if i in (1, 4, 5) else 0, bold=(i == 5),
                  value=str(n) if i == 0 else '',
                  tooltip={0: 'Position', 1: 'Menge', 2: 'Einheit (Stk, m, Std, psch)',
                           3: 'Bezeichnung der Leistung', 4: 'Einzelpreis netto', 5: 'Gesamtpreis (wird berechnet)'}[i])
            x += w
    return top + count * row_h


ROWS_P1, ROWS_P2 = 11, 11


def angebot(path):
    c = canvas.Canvas(str(path), pagesize=A4)
    c.setTitle('Angebot – Haustechnik Frey')
    c.setAuthor(FIRMA['name'])
    c.setSubject('Angebotsvorlage (ausfüllbar)')

    # Seite 1
    letterhead(c)
    fold_marks(c)
    c.setFont('OS', 6.8)
    c.setFillColor(MUTED)
    sender = f"{FIRMA['name']} · {FIRMA['strasse']} · {FIRMA['ort']}"
    c.drawString(LEFT, Y(51.5), sender)
    c.setStrokeColor(MUTED)
    c.setLineWidth(0.3)
    c.line(LEFT, Y(52.4), LEFT + c.stringWidth(sender, 'OS', 6.8), Y(52.4))
    field(c, 'empfaenger', 25, 54.5, 85, 33, multiline=True, size=10,
          tooltip='Empfänger: Name, Straße, PLZ Ort')

    info = [('Angebots-Nr.', 'angebot_nr', ''), ('Datum', 'datum', ''), ('Kunden-Nr.', 'kunden_nr', ''),
            ('Bauvorhaben', 'bauvorhaben', ''), ('Ansprechpartner', 'ansprechpartner', 'Andreas Frey'),
            ('Telefon', 'telefon', FIRMA['tel']), ('Gültig bis', 'gueltig_bis', '')]
    for i, (lab, name, val) in enumerate(info):
        t = 50 + i * 5.6
        text(c, 125, t + 1.0, lab, font='OS-SB', size=7.8, color=MUTED)
        field(c, name, 150, t, 40, 5.0, value=val, size=8.8, tooltip=lab)

    text(c, 25, 96, 'Angebot', font='OS-B', size=20, color=DEEP)
    field(c, 'betreff', 25, 105, CW / mm, 6.2, size=10, bold=True,
          tooltip='Betreff, z. B. Lieferung und Montage einer Luft-Wasser-Wärmepumpe')
    field(c, 'einleitung', 25, 113, CW / mm, 15, multiline=True, size=9.5, box=False,
          value='Sehr geehrte Damen und Herren,\nvielen Dank für Ihre Anfrage. Gerne bieten wir Ihnen die '
                'folgenden Leistungen an:', tooltip='Anrede und Einleitung')

    table_head(c, 130)
    end = table_rows(c, 137, 1, ROWS_P1)
    text(c, RIGHT / mm, end + 2, 'Fortsetzung und Summe auf Seite 2', size=7.5, color=MUTED, align='right')
    footer(c, 1, 2, 'Angebot')
    c.showPage()

    # Seite 2
    letterhead(c, compact=True)
    fold_marks(c)
    text(c, RIGHT / mm, 11, 'Angebot – Fortsetzung', font='OS-B', size=11, color=DEEP, align='right')
    table_head(c, 26)
    end = table_rows(c, 33, ROWS_P1 + 1, ROWS_P2)

    t = end + 4
    # Summenblock
    sx, sw = 120, 70
    rows = [('Summe netto', 'netto', False), ('MwSt.', 'mwst', False)]
    for i, (lab, name, _) in enumerate(rows):
        yy = t + i * 6.4
        text(c, sx + 2, yy + 1.2, lab, font='OS-SB', size=8.8)
        if name == 'mwst':
            field(c, 'mwst_satz', sx + 15, yy + 0.2, 10, 5.2, value='19', size=8.8, align=1, tooltip='MwSt.-Satz in %')
            text(c, sx + 25.8, yy + 1.2, '%', font='OS-SB', size=8.8)
        field(c, name, sx + sw - 30, yy + 0.2, 30, 5.2, size=9, box=False, align=2, tooltip=lab + ' (wird berechnet)')
        c.setStrokeColor(LINE)
        c.line(sx * mm, Y(yy + 6), (sx + sw) * mm, Y(yy + 6))
    yy = t + 13.4
    c.setFillColor(PURPLE)
    c.roundRect(sx * mm, Y(yy, 8), sw * mm, 8 * mm, 1.2 * mm, stroke=0, fill=1)
    text(c, sx + 2.5, yy + 2.1, 'Gesamtbetrag brutto', font='OS-B', size=9.5, color=colors.white)
    c.setFillColor(colors.white)
    c.roundRect((sx + sw - 31) * mm, Y(yy + 1.2, 5.6), 30 * mm, 5.6 * mm, 1 * mm, stroke=0, fill=1)
    field(c, 'brutto', sx + sw - 31, yy + 1.2, 30, 5.6, size=10, box=False, align=2, bold=True,
          tooltip='Gesamtbetrag brutto (wird berechnet)')

    # §35a links neben den Summen
    text(c, 25, t + 1.2, 'Lohnanteil netto (§ 35a EStG)', font='OS-SB', size=8.2, color=MUTED)
    field(c, 'lohnanteil', 25, t + 5.4, 40, 5.6, size=9, align=2, tooltip='Enthaltener Lohnanteil netto in €')
    text(c, 66, t + 6.6, '€', size=9)
    text(c, 25, t + 12.6, 'Für Privatkunden steuerlich absetzbar (Handwerkerleistung).', size=7.2, color=MUTED)

    t = yy + 13
    section(c, t, 'Hinweise & Bedingungen')
    field(c, 'hinweise', 25, t + 7, CW / mm, 27, multiline=True, size=8.6, tooltip='Hinweise und Bedingungen',
          value='- Ausführung durch unseren eigenen Meisterbetrieb, Termin nach Absprache.\n'
                '- Zahlbar innerhalb von 14 Tagen nach Rechnungsstellung ohne Abzug.\n'
                '- Dieses Angebot ist 4 Wochen gültig. Mehr- oder Minderleistungen werden nach tatsächlichem Aufwand abgerechnet.\n'
                '- Bei der Beantragung von Fördermitteln (z. B. KfW 458) unterstützen wir Sie gerne.')

    t = t + 38
    text(c, 25, t, 'Wir freuen uns auf Ihren Auftrag.', size=9.5)
    text(c, 25, t + 5, 'Mit freundlichen Grüßen', size=9.5)
    c.setStrokeColor(INK)
    c.setLineWidth(0.5)
    c.line(25 * mm, Y(t + 22), 85 * mm, Y(t + 22))
    text(c, 25, t + 23.5, 'Andreas Frey · ' + FIRMA['name'], size=7.8, color=MUTED)

    bx, bw = 100, 90
    c.setStrokeColor(PURPLE)
    c.setLineWidth(0.8)
    c.setFillColor(TINT)
    c.roundRect(bx * mm, Y(t - 2, 31), bw * mm, 31 * mm, 2 * mm, stroke=1, fill=1)
    text(c, bx + 4, t + 0.5, 'Auftragserteilung', font='OS-B', size=10, color=DEEP)
    text(c, bx + 4, t + 5.6, 'Hiermit beauftrage ich die Ausführung zu den Bedingungen', size=7.8)
    text(c, bx + 4, t + 9.0, 'dieses Angebots.', size=7.8)
    field(c, 'auftrag_ort_datum', bx + 4, t + 14.2, 34, 5.6, size=8.8, tooltip='Ort, Datum')
    c.setStrokeColor(INK)
    c.setLineWidth(0.5)
    c.line((bx + 42) * mm, Y(t + 19.8), (bx + bw - 4) * mm, Y(t + 19.8))
    text(c, bx + 4, t + 21.4, 'Ort, Datum', size=7, color=MUTED)
    text(c, bx + 42, t + 21.4, 'Unterschrift Auftraggeber', size=7, color=MUTED)

    footer(c, 2, 2, 'Angebot')
    c.showPage()
    c.save()


# ---------- AUFMASS ----------
def info_grid(c, top, items, cols=2):
    colw = (CW / mm - 6) / cols
    for i, (lab, name, h) in enumerate(items):
        col = i % cols
        row = i // cols
        x = 25 + col * (colw + 6)
        t = top + row * 11
        label(c, x, t, lab)
        field(c, name, x, t + 3.4, colw, h, size=9, multiline=h > 6, tooltip=lab)
    return top + ((len(items) + cols - 1) // cols) * 11


AM_COLS = [('Pos.', 11), ('Bauteil / Leistung / Ort', 64), ('Berechnung (z. B. 2 × 3,50)', 50), ('Menge', 22), ('Einheit', 18)]


def aufmass(path):
    c = canvas.Canvas(str(path), pagesize=A4)
    c.setTitle('Aufmaß & Vor-Ort-Aufnahme – Haustechnik Frey')
    c.setAuthor(FIRMA['name'])
    c.setSubject('Aufmaßvorlage (ausfüllbar)')
    pages = 3

    # ---- Seite 1: Aufmaß ----
    letterhead(c)
    text(c, 25, 35, 'Aufmaß', font='OS-B', size=20, color=DEEP)
    text(c, 25, 44, 'Mengenermittlung vor Ort – Grundlage für Angebot bzw. Abrechnung', size=8.5, color=MUTED)

    t = 51
    label(c, 25, t, 'Auftraggeber (Name, Anschrift, Telefon)')
    field(c, 'am_kunde', 25, t + 3.4, 80, 19, multiline=True, size=9, tooltip='Auftraggeber')
    label(c, 110, t, 'Bauvorhaben / Einsatzort')
    field(c, 'am_bauvorhaben', 110, t + 3.4, 80, 8, multiline=True, size=9, tooltip='Bauvorhaben / Einsatzort')
    label(c, 110, t + 13, 'Auftrags-Nr.')
    field(c, 'am_auftrag_nr', 110, t + 16.4, 38, 6, size=9, tooltip='Auftrags-Nr.')
    label(c, 152, t + 13, 'Datum')
    field(c, 'am_datum', 152, t + 16.4, 38, 6, size=9, tooltip='Datum')

    t = 77
    label(c, 25, t, 'Aufgenommen von')
    field(c, 'am_aufgenommen', 25, t + 3.4, 50, 6, size=9, tooltip='Aufgenommen von')
    label(c, 80, t, 'Gewerk')
    x = 80
    for key, lab in [('wp', 'Wärmepumpe'), ('heizung', 'Heizung'), ('sanitaer', 'Sanitär'), ('bad', 'Bad'), ('solar', 'Solar')]:
        x = checkbox(c, f'am_gewerk_{key}', x, t + 4.6, lab, font_size=8)

    # Tabelle
    t = 90
    c.setFillColor(PURPLE)
    c.roundRect(LEFT, Y(t, 7), CW, 7 * mm, 1.2 * mm, stroke=0, fill=1)
    x = 25
    for i, (h, w) in enumerate(AM_COLS):
        if i == 3:
            text(c, x + w - 1.8, t + 1.8, h, font='OS-B', size=7.8, color=colors.white, align='right')
        else:
            text(c, x + 1.8, t + 1.8, h, font='OS-B', size=7.8, color=colors.white)
        x += w
    rh = 8.2
    rows = 18
    for r in range(rows):
        tt = t + 7 + r * rh
        if r % 2 == 0:
            c.setFillColor(TINT)
            c.rect(LEFT, Y(tt, rh), CW, rh * mm, stroke=0, fill=1)
        c.setStrokeColor(LINE)
        c.setLineWidth(0.4)
        c.line(LEFT, Y(tt + rh), RIGHT, Y(tt + rh))
        x = 25
        for i, (_, w) in enumerate(AM_COLS):
            name = ['pos', 'bauteil', 'rechnung', 'menge', 'einheit'][i] + f'_am_{r + 1}'
            field(c, name, x + 0.5, tt + 1.2, w - 1, rh - 2.4, size=8.6, box=False,
                  value=str(r + 1) if i == 0 else '', align=2 if i == 3 else 0,
                  tooltip=['Position', 'Bauteil / Leistung / Ort', 'Berechnung', 'Menge', 'Einheit'][i])
            x += w
    t = t + 7 + rows * rh + 5

    c.setStrokeColor(INK)
    c.setLineWidth(0.5)
    c.line(25 * mm, Y(t + 12), 100 * mm, Y(t + 12))
    c.line(115 * mm, Y(t + 12), 190 * mm, Y(t + 12))
    text(c, 25, t + 13.4, 'Ort, Datum, Unterschrift Auftraggeber', size=7, color=MUTED)
    text(c, 115, t + 13.4, 'Unterschrift Haustechnik Frey', size=7, color=MUTED)
    text(c, 25, t, 'Aufmaß gemeinsam aufgenommen und anerkannt:', font='OS-SB', size=8.2)
    footer(c, 1, pages, 'Aufmaß')
    c.showPage()

    # ---- Seite 2: Vor-Ort-Aufnahme Wärmepumpe ----
    letterhead(c, compact=True)
    text(c, RIGHT / mm, 9.5, 'Vor-Ort-Aufnahme Wärmepumpe', font='OS-B', size=12, color=DEEP, align='right')
    text(c, RIGHT / mm, 15.5, 'Luft-Wasser-Wärmepumpe', size=8, color=MUTED, align='right')

    def row_fields(top, specs):
        """specs: Liste (label, name, breite_mm, einheit)"""
        x = 25
        for lab, name, w, unit in specs:
            lw = c.stringWidth(lab, 'OS-SB', 7.2) / mm
            uw = (1 + c.stringWidth(unit, 'OS', 8) / mm) if unit else 0
            w = max(w, lw - uw)
            label(c, x, top, lab)
            field(c, name, x, top + 3.6, w, 6.4, size=9, tooltip=lab, align=2 if unit else 0)
            if unit:
                text(c, x + w + 1, top + 5.0, unit, size=8, color=MUTED)
            x += w + uw + 5
        assert x <= 191, (specs, x)
        return top + 13

    def checks(top, title, opts, start=25):
        if title:
            label(c, start, top, title)
            top += 3.8
        x = start
        for key, lab in opts:
            x = checkbox(c, key, x, top + 0.6, lab, font_size=8.2)
        return top + 8

    t = 26
    section(c, t, 'Gebäude')
    t = row_fields(t + 7.5, [('Baujahr', 'wp_baujahr', 20, ''), ('Wohnfläche', 'wp_wohnflaeche', 20, 'm²'),
                             ('Beheizte Fläche', 'wp_beheizt', 20, 'm²'), ('Personen im Haushalt', 'wp_personen', 18, ''),
                             ('Fenster (Baujahr)', 'wp_fenster', 22, '')])
    t = checks(t, 'Dämmzustand', [('wp_daemm_unsaniert', 'unsaniert'), ('wp_daemm_teil', 'teilsaniert'),
                                   ('wp_daemm_saniert', 'saniert / Neubau'), ('wp_energieausweis', 'Energieausweis vorhanden')])

    t += 3.5
    section(c, t, 'Bestandsheizung')
    t = checks(t + 7.5, 'Energieträger', [('wp_alt_oel', 'Öl'), ('wp_alt_gas', 'Gas'), ('wp_alt_strom', 'Strom / Nachtspeicher'),
                                           ('wp_alt_holz', 'Holz / Pellets'), ('wp_alt_sonst', 'Sonstiges')])
    t = row_fields(t, [('Hersteller / Typ', 'wp_alt_typ', 52, ''), ('Baujahr', 'wp_alt_baujahr', 18, ''),
                       ('Leistung', 'wp_alt_kw', 16, 'kW'), ('Verbrauch / Jahr', 'wp_alt_verbrauch', 30, 'l · m³ · kWh')])
    t = checks(t, 'Warmwasser', [('wp_ww_heizung', 'über Heizung'), ('wp_ww_elektrisch', 'elektrisch / Durchlauferhitzer'),
                                  ('wp_ww_solar', 'Solarthermie vorhanden')])

    t += 3.5
    section(c, t, 'Wärmeübergabe')
    t = checks(t + 7.5, None, [('wp_fbh', 'Fußbodenheizung'), ('wp_hk', 'Heizkörper'), ('wp_gemischt', 'gemischt'),
                                ('wp_hk_erneuern', 'Heizkörpertausch prüfen')])
    t = row_fields(t, [('Max. Vorlauftemperatur', 'wp_vorlauf', 18, '°C'), ('Anzahl Heizkörper', 'wp_hk_anzahl', 18, ''),
                       ('Heizkreise', 'wp_heizkreise', 16, ''), ('Bemerkung', 'wp_uebergabe_notiz', 52, '')])

    t += 3.5
    section(c, t, 'Außengerät')
    t = checks(t + 7.5, 'Aufstellort', [('wp_aufst_boden', 'Boden / Garten'), ('wp_aufst_wand', 'Wandkonsole'),
                                         ('wp_aufst_dach', 'Flachdach / Garage'), ('wp_fundament_neu', 'Fundament neu')])
    t = row_fields(t, [('Abstand Grundstücksgrenze', 'wp_abst_grenze', 16, 'm'), ('Abstand Nachbarfenster', 'wp_abst_fenster', 16, 'm'),
                       ('Leitungsweg außen – innen', 'wp_leitung', 16, 'm'), ('Wanddurchbruch Ø / Wandstärke', 'wp_kernbohrung', 26, 'mm / cm')])
    t = checks(t, 'Kondensat', [('wp_kond_sicker', 'Versickerung / Kiesbett'), ('wp_kond_kanal', 'Kanalanschluss'),
                                 ('wp_kond_klaeren', 'noch klären')])

    t += 3.5
    section(c, t, 'Technikraum')
    t = row_fields(t + 7.5, [('Raum', 'wp_raum', 32, ''), ('Stellfläche B × T', 'wp_stellflaeche', 26, 'cm'),
                             ('Raumhöhe', 'wp_raumhoehe', 16, 'cm'), ('Türbreite', 'wp_tuerbreite', 16, 'cm')])
    t = checks(t, None, [('wp_speicher', 'Warmwasserspeicher'), ('wp_puffer', 'Pufferspeicher'),
                          ('wp_altanlage_raus', 'Demontage / Entsorgung Altanlage'), ('wp_tank_raus', 'Tank entsorgen')])

    t += 3.5
    section(c, t, 'Elektro')
    t = checks(t + 7.5, 'Zählerschrank', [('wp_zs_platz', 'Platz für WP-Zähler'), ('wp_zs_tausch', 'Umbau / Tausch nötig'),
                                           ('wp_zs_pruefen', 'Elektriker prüft'), ('wp_pv', 'PV-Anlage vorhanden')])
    t = row_fields(t, [('Netzbetreiber', 'wp_netzbetreiber', 40, ''), ('Hausanschluss', 'wp_hausanschluss', 16, 'A'),
                       ('PV-Leistung', 'wp_pv_kwp', 16, 'kWp'), ('Kabelweg Zähler – WP', 'wp_kabelweg', 16, 'm')])
    footer(c, 2, pages, 'Aufmaß')
    c.showPage()

    # ---- Seite 3: Fotos, Skizze, Notizen ----
    letterhead(c, compact=True)
    text(c, RIGHT / mm, 9.5, 'Vor-Ort-Aufnahme Wärmepumpe', font='OS-B', size=12, color=DEEP, align='right')
    text(c, RIGHT / mm, 15.5, 'Fotos · Skizze · Notizen', size=8, color=MUTED, align='right')
    t = 26
    section(c, t, 'Fotos gemacht')
    opts = [('foto_aufstellort', 'Aufstellort außen'), ('foto_fassade', 'Fassade / Leitungsweg'), ('foto_heizraum', 'Heizraum gesamt'),
            ('foto_typenschild', 'Typenschild Altanlage'), ('foto_zaehler', 'Zählerschrank (offen)'), ('foto_hk', 'Heizkörper / Verteiler'),
            ('foto_tank', 'Tank / Lagerraum'), ('foto_zugang', 'Zugang / Transportweg')]
    for i, (k, lab) in enumerate(opts):
        checkbox(c, k, 25 + (i % 4) * 41.5, t + 8 + (i // 4) * 6.5, lab, font_size=7.8)
    t += 23
    section(c, t, 'Skizze (Grundriss, Aufstellort, Leitungsweg, Abstände)')
    gt, gh = t + 7.5, 112
    c.setFillColor(colors.white)
    c.setStrokeColor(LINE)
    c.setLineWidth(0.6)
    c.roundRect(LEFT, Y(gt, gh), CW, gh * mm, 1.5 * mm, stroke=1, fill=1)
    c.setStrokeColor(HexColor('#ECE5F0'))
    c.setLineWidth(0.3)
    step = 5
    xx = 25 + step
    while xx < RIGHT / mm - 0.5:
        c.line(xx * mm, Y(gt + 0.4), xx * mm, Y(gt + gh - 0.4))
        xx += step
    yy = gt + step
    while yy < gt + gh - 0.5:
        c.line(LEFT + 0.4 * mm, Y(yy), RIGHT - 0.4 * mm, Y(yy))
        yy += step
    text(c, RIGHT / mm - 2, gt + gh - 4.2, '1 Kästchen = ______ m', size=6.8, color=MUTED, align='right')

    t = gt + gh + 5
    section(c, t, 'Notizen / Kundenwünsche / offene Punkte')
    field(c, 'notizen', 25, t + 7.5, CW / mm, 268 - (t + 7.5) - 6, multiline=True, size=9, tooltip='Notizen')
    footer(c, 3, pages, 'Aufmaß')
    c.showPage()
    c.save()


def finalize(raw, final):
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import NameObject, NumberObject, TextStringObject
    w = PdfWriter(clone_from=PdfReader(str(raw)))
    for page in w.pages:
        for a in page.get('/Annots', []):
            a = a.get_object()
            name = a.get('/T')
            if name in ALIGN:
                a[NameObject('/Q')] = NumberObject(ALIGN[name])
    w._root_object[NameObject('/Lang')] = TextStringObject('de-DE')
    # Standardschrift für Feldinhalte (/Helv) in den Formular-Ressourcen hinterlegen
    from pypdf.generic import DictionaryObject
    fonts = w._root_object['/AcroForm']['/DR']['/Font']
    if '/Helv' not in fonts:
        fonts[NameObject('/Helv')] = w._add_object(DictionaryObject({
            NameObject('/Type'): NameObject('/Font'), NameObject('/Subtype'): NameObject('/Type1'),
            NameObject('/BaseFont'): NameObject('/Helvetica'), NameObject('/Encoding'): NameObject('/WinAnsiEncoding'),
            NameObject('/Name'): NameObject('/Helv')}))
    w._root_object['/AcroForm'][NameObject('/DA')] = TextStringObject('/Helv 0 Tf 0 g')
    w.write(str(final))
    raw.unlink()


OUT.mkdir(parents=True, exist_ok=True)
angebot(OUT / 'raw_angebot.pdf')
aufmass(OUT / 'raw_aufmass.pdf')
finalize(OUT / 'raw_angebot.pdf', OUT / 'Frey_Angebot_Vorlage.pdf')
finalize(OUT / 'raw_aufmass.pdf', OUT / 'Frey_Aufmass_Vorlage.pdf')
import json
from pypdf import PdfReader
doku = {}
for art, datei in (('angebot', 'Frey_Angebot_Vorlage.pdf'), ('aufmass', 'Frey_Aufmass_Vorlage.pdf')):
    felder = {}
    for name, f in PdfReader(str(OUT / datei)).get_fields().items():
        if re.search(r'_(am_)?\d+$', name):
            continue  # Tabellenzeilen werden über "positionen" befüllt
        e = {'typ': 'haken' if f.get('/FT') == '/Btn' else 'text', 'bedeutung': str(f.get('/TU', name))}
        if f.get('/V') and e['typ'] == 'text':
            e['vorgabe'] = str(f['/V'])
        felder[name] = e
    doku[art] = felder
(OUT / 'felder.json').write_text(json.dumps(doku, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print('ok')
