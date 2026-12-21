#!/usr/bin/env python3
"""Crop building / ore sprites out of /inputs/mockup.png into src/assets/*.png.

Usage:  python3 tools/crop_assets.py [--preview]     (idempotent; needs only Pillow)

Crop table (coordinates in mockup pixels, 1672x941).  Each source is a bounding
rect plus an optional "keep" polygon: everything outside the polygon is forced
to background so that neighbouring units / buildings do not bleed in.

| source        | rect (x0,y0,x1,y1)   | notes                                           |
|---------------|----------------------|-------------------------------------------------|
| hq_teal       | 8,78,482,452         | polygon cuts power plant, factory, unit at right |
| factory_teal  | 270,418,600,684      | polygon cuts crane, conveyor units, bottom units |
| power_teal    | 0,384,232,606        | polygon cuts pipes/factory                      |
| fab_teal      | 730,606,940,786      | polygon cuts helper robot below                 |
| ore_pile      | 1405,305,1655,495    | orange-side crane + crate pile, power plant cut |
| ore_pile2     | 246,700,420,842      | lower-left grey crates + crystal crate           |
| *_orange      | (hue shift of the teal sprite; mockup orange HQ/power are cut by image edge,
|               |  orange factory has a unit parked in the gate)                  |

Pipeline: keep-polygon -> colour-key the sand from the crop border (flood fill,
connected background only, so cream armour plates inside buildings survive) ->
drop speckles -> 1px erode + 1px gaussian soft edge -> edge colour decontamination
(colours of the 1-2px edge band are pulled from the interior) -> optional hue shift
-> trim to bbox + 2px margin -> downscale to <=600px -> write PNG + manifest.json.
"""
import colorsys
import json
import os
import sys
from collections import deque

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = '/inputs/mockup.png'
OUT = os.path.join(ROOT, 'src', 'assets')
MAX_SIDE = 600
MARGIN = 2

# ---------------------------------------------------------------------------
# crop definitions (global mockup coordinates)
# ---------------------------------------------------------------------------
CROPS = {
    'hq_teal': dict(
        rect=(8, 78, 482, 452),
        keep=[(0, 60), (490, 60), (490, 355), (446, 356), (442, 376), (438, 398), (400, 405), (352, 428),
              (330, 442), (270, 452), (215, 448), (185, 425), (150, 405), (112, 392),
              (66, 392), (30, 400), (0, 400)]),
    'factory_teal': dict(
        rect=(270, 418, 600, 684),
        keep=[(270, 418), (600, 418), (600, 580), (585, 590), (540, 610), (500, 640),
              (480, 650), (440, 650), (400, 670), (360, 684), (270, 684)]),
    'power_teal': dict(
        rect=(0, 384, 232, 606),
        keep=[(0, 384), (232, 384), (232, 470), (205, 470), (205, 606), (0, 606)]),
    'fab_teal': dict(
        rect=(730, 606, 940, 786),
        keep=[(730, 606), (940, 606), (940, 786), (730, 786)]),
    'ore_pile': dict(
        rect=(1405, 305, 1655, 495),
        keep=[(1405, 305), (1520, 305), (1520, 360), (1655, 360), (1655, 495), (1405, 495)]),
    'ore_pile2': dict(
        rect=(246, 700, 420, 842),
        keep=[(246, 704), (286, 704), (300, 722), (330, 738), (368, 740), (380, 736),
              (402, 736), (402, 760), (420, 760), (420, 842), (246, 842)]),
}

# name -> (source crop, hue shift direction or None)
OUTPUTS = {
    'hq_teal': ('hq_teal', None),
    'hq_orange': ('hq_teal', 'to_orange'),
    'factory_teal': ('factory_teal', None),
    'factory_orange': ('factory_teal', 'to_orange'),
    'power_teal': ('power_teal', None),
    'power_orange': ('power_teal', 'to_orange'),
    'fabricator_teal': ('fab_teal', None),
    'fabricator_orange': ('fab_teal', 'to_orange'),
    'ore_pile': ('ore_pile', None),
    'ore_pile2': ('ore_pile2', None),
}

# Manifest: anchor (ground centre of the footprint diamond) as fractions of the
# final sprite size, and footprint diamond width as a fraction of sprite width.
# (estimated by eye from the crops)
MANIFEST_FRAC = {
    'hq': dict(ax=0.50, ay=0.70, foot=0.86),
    'factory': dict(ax=0.46, ay=0.66, foot=0.90),
    'power': dict(ax=0.50, ay=0.70, foot=0.88),
    'fabricator': dict(ax=0.50, ay=0.70, foot=0.88),
    'ore_pile': dict(ax=0.55, ay=0.72, foot=0.70),
    'ore_pile2': dict(ax=0.55, ay=0.70, foot=0.80),
}


# ---------------------------------------------------------------------------
def is_bg_pixel(p, ref, tol):
    r, g, b = p
    d = abs(r - ref[0]) + abs(g - ref[1]) + abs(b - ref[2])
    if d < tol:
        return True
    # shadowed / dusty sand: beige hue, moderate saturation, bright enough
    mx, mn = max(r, g, b), min(r, g, b)
    if mx < 125 or not (r >= g >= b):
        return False
    sat = (mx - mn) / float(mx)
    if not (0.10 <= sat <= 0.42):
        return False
    h = colorsys.rgb_to_hsv(r / 255., g / 255., b / 255.)[0] * 360
    return 10 <= h <= 48


def is_strict_sand(p, ref):
    r, g, b = p
    d = abs(r - ref[0]) + abs(g - ref[1]) + abs(b - ref[2])
    mx, mn = max(r, g, b), min(r, g, b)
    return d < 34 and mx > 0 and (mx - mn) / float(mx) >= 0.17


def key_background(img, forced_bg):
    """Return 2D list fg[y][x] (True = foreground) using flood fill from the border."""
    w, h = img.size
    px = img.load()
    # reference sand colour: median of border pixels that are outside the polygon
    samples = []
    for x in range(w):
        for y in (0, h - 1):
            if not forced_bg[y][x]:
                samples.append(px[x, y])
    for y in range(h):
        for x in (0, w - 1):
            if not forced_bg[y][x]:
                samples.append(px[x, y])
    samples = [s for s in samples if s[0] > 170 and s[0] >= s[1] >= s[2]] or [(225, 200, 165)]
    ref = tuple(sorted(s[i] for s in samples)[len(samples) // 2] for i in range(3))
    tol = 46
    bg = [[False] * w for _ in range(h)]
    dq = deque()
    for y in range(h):
        for x in range(w):
            if forced_bg[y][x]:
                bg[y][x] = True
                dq.append((x, y))
    for x in range(w):
        for y in (0, h - 1):
            if not bg[y][x] and is_bg_pixel(px[x, y], ref, tol):
                bg[y][x] = True
                dq.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            if not bg[y][x] and is_bg_pixel(px[x, y], ref, tol):
                bg[y][x] = True
                dq.append((x, y))
    while dq:
        x, y = dq.popleft()
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= nx < w and 0 <= ny < h and not bg[ny][nx] and is_bg_pixel(px[nx, ny], ref, tol):
                bg[ny][nx] = True
                dq.append((nx, ny))
    fg = [[not bg[y][x] for x in range(w)] for y in range(h)]
    # enclosed pockets of clearly-sand colour (e.g. between a building and a pipe)
    strict = [[fg[y][x] and is_strict_sand(px[x, y], ref) for x in range(w)] for y in range(h)]
    for comp in components(strict, w, h):
        if len(comp) >= 40:
            for x, y in comp:
                fg[y][x] = False
    return fg


def components(fg, w, h):
    seen = [[False] * w for _ in range(h)]
    comps = []
    for y in range(h):
        for x in range(w):
            if fg[y][x] and not seen[y][x]:
                seen[y][x] = True
                comp = [(x, y)]
                i = 0
                while i < len(comp):
                    cx, cy = comp[i]
                    i += 1
                    for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                        if 0 <= nx < w and 0 <= ny < h and fg[ny][nx] and not seen[ny][nx]:
                            seen[ny][nx] = True
                            comp.append((nx, ny))
                comps.append(comp)
    return comps


def mask_to_img(fg, w, h):
    m = Image.new('L', (w, h), 0)
    m.putdata([255 if fg[y][x] else 0 for y in range(h) for x in range(w)])
    return m


def decontaminate(rgb, solid, w, h, layers=4):
    """Replace colours of pixels outside `solid` (L mask) with colours propagated from it."""
    px = rgb.load()
    sp = solid.load()
    done = [[sp[x, y] > 127 for x in range(w)] for y in range(h)]
    out = rgb.copy()
    op = out.load()
    frontier = [(x, y) for y in range(h) for x in range(w) if done[y][x]]
    # only boundary pixels of solid matter as sources
    for _ in range(layers):
        acc = {}
        for x, y in frontier:
            c = op[x, y]
            for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1),
                           (x + 1, y + 1), (x - 1, y - 1), (x + 1, y - 1), (x - 1, y + 1)):
                if 0 <= nx < w and 0 <= ny < h and not done[ny][nx]:
                    a = acc.setdefault((nx, ny), [0, 0, 0, 0])
                    a[0] += c[0]; a[1] += c[1]; a[2] += c[2]; a[3] += 1
        frontier = []
        for (x, y), a in acc.items():
            op[x, y] = (a[0] // a[3], a[1] // a[3], a[2] // a[3])
            done[y][x] = True
            frontier.append((x, y))
    return out


def extract(name, cfg, full):
    x0, y0, x1, y1 = cfg['rect']
    w, h = x1 - x0, y1 - y0
    img = full.crop((x0, y0, x1, y1)).convert('RGB')
    poly = Image.new('L', (w, h), 0)
    ImageDraw.Draw(poly).polygon([(px - x0, py - y0) for px, py in cfg['keep']], fill=255)
    pp = poly.load()
    forced = [[pp[x, y] < 128 for x in range(w)] for y in range(h)]
    fg = key_background(img, forced)
    comps = components(fg, w, h)
    comps.sort(key=len, reverse=True)
    keep_min = max(60, len(comps[0]) // 25)
    fg = [[False] * w for _ in range(h)]
    for c in comps:
        if len(c) >= keep_min:
            for x, y in c:
                fg[y][x] = True
    mask = mask_to_img(fg, w, h)
    solid = mask.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MinFilter(3))
    # soft 1px gaussian edge, shrunk by ~0.6px (levels) - keeps 2-3px poles/antennas alive
    alpha = mask.filter(ImageFilter.GaussianBlur(1.0)).point(lambda v: max(0, min(255, int((v - 70) * 255 / 150.))))
    # light speckle cleanup of the alpha (kill near-invisible pixels)
    alpha = alpha.point(lambda v: 0 if v < 8 else v)
    clean = decontaminate(img, solid, w, h)
    # interior pixels keep their original colour, edge band uses propagated colour
    rgb = Image.composite(img, clean, solid)
    rgba = rgb.convert('RGBA')
    rgba.putalpha(alpha)
    return rgba


def hue_shift(img, mode):
    out = img.copy()
    px = out.load()
    w, h = out.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            hh, s, v = colorsys.rgb_to_hsv(r / 255., g / 255., b / 255.)
            deg = hh * 360
            if s < 0.30 or v < 0.16:
                continue
            if mode == 'to_orange' and 150 <= deg <= 225:
                t = (deg - 150) / 75.0           # teal 178 -> ~25, blue glow -> ~34
                nd = 14 + t * 22
                s2 = min(1.0, s * 1.05)
                v2 = min(1.0, v * 1.04)
            elif mode == 'to_teal' and 8 <= deg <= 36:
                t = (deg - 8) / 28.0
                nd = 168 + t * 30
                s2, v2 = s, v
            else:
                continue
            r2, g2, b2 = colorsys.hsv_to_rgb(nd / 360., s2, v2)
            px[x, y] = (int(r2 * 255 + .5), int(g2 * 255 + .5), int(b2 * 255 + .5), a)
    return out


def trim(img):
    bbox = img.getchannel('A').point(lambda v: 255 if v > 6 else 0).getbbox()
    img = img.crop(bbox)
    canvas = Image.new('RGBA', (img.width + 2 * MARGIN, img.height + 2 * MARGIN), (0, 0, 0, 0))
    canvas.paste(img, (MARGIN, MARGIN))
    return canvas


def fit(img):
    m = max(img.size)
    if m > MAX_SIDE:
        k = MAX_SIDE / float(m)
        img = img.resize((max(1, round(img.width * k)), max(1, round(img.height * k))), Image.LANCZOS)
    return img


def main():
    os.makedirs(OUT, exist_ok=True)
    full = Image.open(SRC).convert('RGB')
    cache = {}
    manifest = {}
    for out_name, (src, shift) in OUTPUTS.items():
        if src not in cache:
            cache[src] = extract(src, CROPS[src], full)
        img = cache[src]
        if shift:
            img = hue_shift(img, shift)
        img = fit(trim(img))
        img.save(os.path.join(OUT, out_name + '.png'), optimize=True)
        key = out_name.rsplit('_', 1)[0] if out_name.endswith(('_teal', '_orange')) else out_name
        f = MANIFEST_FRAC[key]
        manifest[out_name] = dict(w=img.width, h=img.height, ax=round(img.width * f['ax']),
                                  ay=round(img.height * f['ay']), foot=round(img.width * f['foot']))
        print(out_name, img.size)
        if '--preview' in sys.argv:
            bgc = Image.new('RGBA', img.size, (255, 0, 255, 255))
            bgc.alpha_composite(img)
            bgc.convert('RGB').save('/tmp/c/prev_%s.png' % out_name)
    with open(os.path.join(OUT, 'manifest.json'), 'w') as fh:
        json.dump(manifest, fh, indent=2)
        fh.write('\n')


if __name__ == '__main__':
    main()
