#!/usr/bin/env python3
"""Baut das Master-Paket für Agenten: dist/Frey_Materialaufmass_Master_v<version>.zip

    python paket_bauen.py

Das ZIP enthält alles, was ein Agent braucht (Code, Schrift, Logo, Schema, Anweisung, UGL-Format, Beispiel)
und ist zugleich als Claude-Skill hochladbar (SKILL.md im Ordner).
"""
import re
import zipfile
from pathlib import Path

HIER = Path(__file__).resolve().parent
ASSETS = HIER.parent / 'assets'
VERSION = re.search(r"VORLAGE_VERSION = '([^']+)'", (HIER / 'materialaufmass.py').read_text()).group(1)
ORDNER = 'frey_materialaufmass'

anweisung = (HIER / 'MASTER-ANWEISUNG.md').read_text(encoding='utf-8')
skill = ('---\nname: frey-materialaufmass\n'
         'description: Erstellt standardisierte Materialaufmaße (PDF) für Frey Haustechnik aus Baustellennotizen, '
         'Fotos und Lieferscheinen samt ADDISON-UGL-Importdatei – immer mit der zentralen Vorlage, ohne Preise und Arbeitszeiten.\n---\n\n' + anweisung)

dateien = {
    'materialaufmass.py': HIER / 'materialaufmass.py',
    'layout.py': HIER / 'layout.py',
    'ugl.py': HIER / 'ugl.py',
    'UGL-FORMAT.md': HIER / 'UGL-FORMAT.md',
    'schema.json': HIER / 'schema.json',
    'beispiel_schlingmann.json': HIER / 'beispiele' / 'schlingmann-badsanierung.json',
    'assets/logo-mark.svg': ASSETS / 'logo-mark.svg',
    **{f'assets/fonts/{f.name}': f for f in sorted((ASSETS / 'fonts').glob('*.ttf'))},
}

ziel = HIER / 'dist' / f'Frey_Materialaufmass_Master_v{VERSION}.zip'
ziel.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(ziel, 'w', zipfile.ZIP_DEFLATED) as z:
    for name, quelle in dateien.items():
        z.write(quelle, f'{ORDNER}/{name}')
    z.writestr(f'{ORDNER}/MASTER-ANWEISUNG.md', anweisung)
    z.writestr(f'{ORDNER}/SKILL.md', skill)
print(ziel)
