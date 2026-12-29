"""Regenerate the optional box-drawing face from the bundled OFL font."""

from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

folder = Path(__file__).parent
font = TTFont(folder / 'FiraCodeNerdFontMono-Regular.woff2', recalcTimestamp=False)
options = subset.Options()
options.hinting = False
options.drop_tables.append('PfEd')
lines = subset.Subsetter(options)
lines.populate(unicodes=range(0x2500, 0x2580))
lines.subset(font)

# The source centers strokes at (600, 700) with edges at +/-80 and +/-240.
# Center them on the cell, keep heavy strokes near 1px at 16px, and preserve
# the gap between double lines. Diagonals already cross the cell corner to corner.
for code, name in font.getBestCmap().items():
    if 0x2571 <= code <= 0x2573:
        continue
    glyph = font['glyf'][name]
    outer = 120 if 0x2550 <= code <= 0x256C else 64
    edges = {-240: -outer, -80: -40, 80: 40, 240: outer}
    for i, (x, y) in enumerate(glyph.coordinates):
        glyph.coordinates[i] = (600 + edges.get(x - 600, x - 600), 600 + edges.get(y - 700, y - 700))
    glyph.recalcBounds(font['glyf'])
    advance, _ = font['hmtx'][name]
    font['hmtx'][name] = (advance, glyph.xMin)

names = {1: 'Roam Box Lines', 3: 'Roam Box Lines 1.0', 4: 'Roam Box Lines Regular', 6: 'RoamBoxLines-Regular'}
for key, value in names.items():
    font['name'].setName(value, key, 3, 1, 1033)
font.save(folder / 'RoamBoxLines.woff2')
