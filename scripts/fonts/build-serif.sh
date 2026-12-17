#!/bin/sh
# Rebuilds public/fonts/source-serif-4-latin-var.woff2 and -italic.woff2 from
# Adobe's release, with old-style figures (onum, lnum) added. Coverage, vertical
# metrics and every advance width stay those of the files it replaces, so no
# text reflows. Needs python3 and curl; fonttools and brotli install into a
# throwaway venv from the hash-pinned wheels in requirements.txt.
#
#   sh scripts/fonts/build-serif.sh
#
# Steps: subset to the shipped codepoints and features, pin optical size at 14,
# limit weight to 400-700 (two instancer passes: one pass rounds some advances
# one unit wider), then carryover.py copies the shipped OS/2, gasp and prep.
# Last, rename.py names the family Ritchot Serif. Adobe reserves the name
# "Source" under the OFL.
set -eu
# a fixed head.modified, so the same sources always give the same bytes
export SOURCE_DATE_EPOCH="${SOURCE_DATE_EPOCH:-1797292800}"  # 2026-12-15 UTC
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
HERE="$ROOT/scripts/fonts"
if [ -z "${WORK:-}" ]; then
  WORK=$(mktemp -d)
  trap 'rm -rf "$WORK"' EXIT
fi
TAG=4.004R
BASE="https://raw.githubusercontent.com/adobe-fonts/source-serif/$TAG/VAR"
FEATURES=ccmp,dnom,frac,liga,locl,numr,pnum,tnum,kern,mark,mkmk,onum,lnum
UNICODES="U+0020-007E,U+00A0-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+2002,U+2009,U+200B,U+2013-2014,U+2018-201A,U+201C-201E,U+2022,U+2026,U+2032-2033,U+2039-203A,U+2044,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215"

[ -x "$WORK/venv/bin/python" ] || { python3 -m venv "$WORK/venv" && "$WORK/venv/bin/pip" install -q --only-binary=:all: --require-hashes -r "$HERE/requirements.txt"; }
V="$WORK/venv/bin"

for row in \
  "Roman 38e35c59990b5a39ffb9fb841dfa6f5d2a80ce2c5ea004c3e433b1efd83ebbd0 source-serif-4-latin-var" \
  "Italic 40317231cf3c463a80611eb9bf7721af4506bb91edbbb25104f833f77669c9d1 source-serif-4-latin-var-italic"; do
  set -- $row
  src="$WORK/SourceSerif4Variable-$1.ttf"
  [ -f "$src" ] || curl -fsSL "$BASE/SourceSerif4Variable-$1.ttf" -o "$src"
  echo "$2  $src" | shasum -a 256 -c - >/dev/null
  "$V/pyftsubset" "$src" --unicodes="$UNICODES" --layout-features="$FEATURES" \
    --notdef-outline --output-file="$WORK/$1-sub.ttf"
  "$V/fonttools" varLib.instancer -q "$WORK/$1-sub.ttf" opsz=14 -o "$WORK/$1-opsz14.ttf"
  "$V/fonttools" varLib.instancer -q "$WORK/$1-opsz14.ttf" wght=400:700 -o "$WORK/$1-wght.ttf"
  "$V/python" -I "$HERE/carryover.py" "$WORK/$1-wght.ttf" "$ROOT/public/fonts/$3.woff2" "$WORK/$3.woff2"
  "$V/python" -I "$HERE/rename.py" "$WORK/$3.woff2" "Ritchot Serif"
  mv "$WORK/$3.woff2" "$ROOT/public/fonts/$3.woff2"
  echo "built public/fonts/$3.woff2"
done
