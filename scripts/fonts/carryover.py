"""Finish a rebuilt Source Serif 4 subset so its global metrics match the file it replaces.

usage: carryover.py NEW_SUBSET.ttf CURRENT.woff2 OUT.woff2

Copies OS/2, gasp and prep from the current file (the fallback metric overrides
in src/styles/fonts.css are computed from them), drops MVAR (the current file
has none), and writes WOFF2. Glyph outlines, hmtx, HVAR, gvar and the layout
tables stay as built. Rerunning it against its own output changes nothing.
"""
import sys
from fontTools.ttLib import TTFont
from fontTools.otlLib.maxContextCalc import maxCtxFont

new_p, cur_p, out_p = sys.argv[1:4]
new, cur = TTFont(new_p), TTFont(cur_p)
assert sorted(new.getBestCmap()) == sorted(cur.getBestCmap()), "cmap coverage differs"
assert maxCtxFont(new) == cur['OS/2'].usMaxContext, (maxCtxFont(new), cur['OS/2'].usMaxContext)
# every character keeps its default advance, so no text reflows
ncmap, ccmap = new.getBestCmap(), cur.getBestCmap()
moved = [hex(cp) for cp in ccmap if new['hmtx'][ncmap[cp]][0] != cur['hmtx'][ccmap[cp]][0]]
assert not moved, f"advance widths changed: {moved}"
for tag in ('OS/2', 'gasp', 'prep'):
    new[tag] = cur[tag]
if 'MVAR' in new:
    del new['MVAR']
new.flavor = 'woff2'
new.save(out_p)
