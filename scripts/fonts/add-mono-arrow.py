"""Adds the north east arrow (U+2197) to public/fonts/ibm-plex-mono-latin-400.woff2.

The Fontsource latin subset leaves the arrow out, so the "↗" on external links
fell back to a system font. This copies the one glyph, its advance and its
hinting from the full IBM Plex Mono Regular TTF of the same release. Every
glyph already in the subset keeps its bytes. It then runs rename.py, which
names the family Ritchot Mono. IBM reserves the name "Plex" under the OFL.
Run it with the venv that build-serif.sh sets up from requirements.txt. That
script deletes the venv when it ends, unless WORK names a folder to keep it in:

  WORK=/tmp/fonts sh scripts/fonts/build-serif.sh
  /tmp/fonts/venv/bin/python scripts/fonts/add-mono-arrow.py IBMPlexMono-Regular.ttf

The source must be the release the subset came from (2.3): the script checks
the version string and that every glyph the two files share has the same
outline, and stops otherwise. Run it on the Fontsource file, not on its own
output; it refuses a subset that already has the arrow. To rebuild the shipped
file, restore the Fontsource file to the target path first (git history holds
it, on the commit that added the subsets).
"""

import os
import subprocess
import sys

from fontTools.ttLib import TTFont

ADD = 0x2197
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
TARGET = os.path.join(ROOT, 'public', 'fonts', 'ibm-plex-mono-latin-400.woff2')


def outline(font, name):
    glyph = font['glyf'][name]
    coords, ends, flags = glyph.getCoordinates(font['glyf'])
    return list(coords), list(ends), [f & 1 for f in flags], font['hmtx'][name]


def main(source_path):
    src = TTFont(source_path)
    # Keeping head.modified makes the output the same bytes on every run. The
    # head and maxp values already cover the arrow, so they are kept as well.
    dst = TTFont(TARGET, recalcTimestamp=False, recalcBBoxes=False)
    # Read every table now, while the glyph order is still the original one.
    for tag in dst.keys():
        dst[tag]
    version = dst['name'].getDebugName(5)
    if src['name'].getDebugName(5) != version:
        sys.exit(f'source is {src["name"].getDebugName(5)!r}, the subset is {version!r}')
    if ADD in dst.getBestCmap():
        sys.exit('the subset already has U+2197')
    src_cmap = src.getBestCmap()
    for code, name in dst.getBestCmap().items():
        if outline(dst, name) != outline(src, src_cmap[code]):
            sys.exit(f'U+{code:04X} differs from the source; not the same release')
    for tag in ('fpgm', 'prep', 'cvt '):
        if src[tag].compile(src) != dst[tag].compile(dst):
            sys.exit(f'{tag} differs, so the glyph hinting would not carry over')

    name = src_cmap[ADD]
    glyph = src['glyf'][name]
    if glyph.isComposite():
        sys.exit('the source arrow is a composite glyph')
    glyph.expand(src['glyf'])
    head, maxp = dst['head'], dst['maxp']
    if not (head.xMin <= glyph.xMin and glyph.xMax <= head.xMax and head.yMin <= glyph.yMin and glyph.yMax <= head.yMax):
        sys.exit('the arrow falls outside the subset bounding box')
    if len(glyph.coordinates) > maxp.maxPoints or len(glyph.program.getBytecode()) > maxp.maxSizeOfInstructions:
        sys.exit('the arrow exceeds the subset maxp limits')
    order = dst.getGlyphOrder() + [name]
    dst.setGlyphOrder(order)
    dst['glyf'].glyphOrder = order
    dst['glyf'].glyphs[name] = glyph
    dst['hmtx'].metrics[name] = src['hmtx'].metrics[name]
    for table in dst['cmap'].tables:
        if table.isUnicode():
            table.cmap[ADD] = name
    dst.flavor = 'woff2'
    # rename.py writes TARGET from a temporary file. A failed rename leaves the
    # Fontsource file in place, and the script can run again.
    tmp = TARGET + '.tmp'
    rename = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'rename.py')
    try:
        dst.save(tmp)
        subprocess.run([sys.executable, '-I', rename, tmp, 'Ritchot Mono', TARGET], check=True)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    print(f'added U+2197 as {name} to {os.path.relpath(TARGET, ROOT)}')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
