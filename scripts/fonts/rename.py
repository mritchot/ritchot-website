"""Renames the family inside a modified Source Serif 4 or IBM Plex font.

usage: rename.py FONT.woff2 FAMILY [OUT.woff2]

Source Serif 4 reserves the font name "Source" and IBM Plex reserves "Plex"
(SIL OFL 1.1, condition 3). A Modified Version may not carry a Reserved Font
Name, so build-serif.sh and add-mono-arrow.py run this on what they write.

Every name record, on every platform, that holds the old family gets FAMILY in
its place, and FAMILY without spaces where it holds the PostScript form. Style
and instance names stay as they are. The copyright (ID 0), trademark (ID 7)
and license (IDs 13 and 14) records stay verbatim. A CFF table gets the same
change; a CFF2 table holds no names. Every other table keeps its bytes,
apart from the checksum adjustment in head.

It writes OUT, or FONT in place, as WOFF2 with the same transforms and
compression, and prints the name table before and after. The same input gives
the same bytes, and a second run changes nothing.
"""

import re
import sys
from io import BytesIO

from fontTools.ttLib import TTFont

KEEP = {0, 7, 13, 14}
# The reserved families, longest spelling first at each start.
POSTSCRIPT = ('SourceSerif4Variable', 'SourceSerif4', 'SourceSerif', 'IBMPlexMono', 'IBMPlex')
DISPLAY = ('Source Serif 4 Variable', 'Source Serif 4', 'Source Serif', 'IBM Plex Mono', 'IBM Plex', 'Plex')
RESERVED = re.compile('|'.join(map(re.escape, POSTSCRIPT + DISPLAY)))
# The Reserved Font Names themselves, for the check after the rewrite.
GUARD = re.compile('Source|Plex')


def table(font):
    return [f'  {r.platformID}/{r.platEncID}/{r.langID:#x} ID {r.nameID}: {r.toUnicode()}'
            for r in font['name'].names]


def main(path, family, out):
    if RESERVED.search(family):
        sys.exit(f'{family!r} is itself a reserved name')
    ps_family = family.replace(' ', '')

    def swap(text):
        return RESERVED.sub(lambda m: ps_family if m.group() in POSTSCRIPT else family, text)

    with open(path, 'rb') as f:
        font = TTFont(BytesIO(f.read()), recalcTimestamp=False, recalcBBoxes=False)
    if font.flavor != 'woff2':
        sys.exit(f'{path} is not WOFF2')
    before = table(font)
    for record in font['name'].names:
        text = record.toUnicode()
        if record.nameID not in KEEP and swap(text) != text:
            record.string = swap(text)
    left = [f'ID {r.nameID}' for r in font['name'].names if r.nameID not in KEEP and GUARD.search(r.toUnicode())]
    if 'CFF ' in font:
        cff = font['CFF '].cff
        cff.fontNames = [swap(name) for name in cff.fontNames]
        left += [f'CFF name {name}' for name in cff.fontNames if GUARD.search(name)]
        for top in cff.topDictIndex:
            for key in ('FullName', 'FamilyName'):
                if hasattr(top, key):
                    setattr(top, key, swap(getattr(top, key)))
                    if GUARD.search(getattr(top, key)):
                        left.append(f'CFF {key}')

    if left:
        sys.exit(f'reserved name still in {left}')
    ps = font['name'].getDebugName(6)
    if ps and (not re.fullmatch(r'[!-~]{1,63}', ps) or set(ps) & set('[](){}<>/%')):
        sys.exit(f'{ps!r} is not a valid PostScript name')

    print(f'{path}\nbefore:', *before, 'after:', *table(font), sep='\n')
    buffer = BytesIO()
    font.save(buffer)
    with open(out, 'wb') as f:
        f.write(buffer.getvalue())


if __name__ == '__main__':
    if len(sys.argv) not in (3, 4):
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2], sys.argv[-1] if len(sys.argv) == 4 else sys.argv[1])
