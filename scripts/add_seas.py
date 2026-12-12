#!/usr/bin/env python3
"""Paint the five western and northern sea zones (Ocean 1-5) into map.png and write rules/data/seas.json.

Zones are the sea between hand-drawn lines (screenshot coordinates of the GM's sketch, S = 3.84 map px
per screenshot px, origin (0, 52)). Each zone gets its own colour in map.png, a province record, and
the list of land provinces it touches. Idempotent: re-running starts from the land-only map, which is
rebuilt by clearing the Ocean colours first.

Run:  python scripts/add_seas.py        Needs: numpy, pillow, scipy.
Then the Worker adds the provinces to a running campaign by itself (rules/src/seas.ts, ensureSeas).
"""
import json, os
import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAP = os.path.join(ROOT, "web/public/map/map.png")
TERR = os.path.join(ROOT, "web/public/map/terrain.jpg")
STATE = os.path.join(ROOT, "data/initial-state.json")
OUT = os.path.join(ROOT, "rules/data/seas.json")
S, OX, OY = 3.84, 0.0, 52.0
HEX = ["#0000fa", "#0000fb", "#0000fc", "#0000fd", "#0000f9"]
NZ = 5
# Boundary lines between zones, in screenshot px: top of zone k is LINES[k-1]; the bottom of zone 4 is the window edge.
LINES = [
    [(-50, 134), (25, 135), (135, 127), (2000, 127)],
    [(-50, 328), (5, 328), (60, 345), (140, 350), (210, 325), (270, 290), (2000, 290)],
    [(-50, 483), (20, 483), (150, 478), (290, 468), (2000, 468)],
    [(-50, 558), (25, 558), (150, 553), (300, 548), (530, 545), (2000, 545)],
]
BOTTOM = 669
X_MAX = 560                      # zones stop at the east edge of the sketch
CENTRES = [(120, 240), (241, 389), (352, 508), (369, 593), (69, 97)]   # yellow squares, screenshot px (Ocean 5: the "5" in the north)
X5_MAX = 344                      # Ocean 5 runs along the north coast as far east as this (screenshot-1 px)

land_hex = {h.lower() for h in HEX}
img = np.array(Image.open(MAP).convert("RGB"))
H, W, _ = img.shape
code = (img[..., 0].astype(np.int32) << 16) | (img[..., 1].astype(np.int32) << 8) | img[..., 2]
for h in land_hex:                # rebuild from a land-only map
    code[code == int(h[1:], 16)] = 0

state = json.load(open(STATE, encoding="utf-8"))
P = [p for p in state["provinces"] if not p.get("sea")]
lut = np.full((H, W), -1, np.int32)
for i, p in enumerate(P):
    lut[code == int(p["hex"][1:], 16)] = i

t = np.array(Image.open(TERR).convert("RGB").resize((W, H))).astype(int)
sea = np.array([0x16, 0x28, 0x38])
r, g, b = t[..., 0], t[..., 1], t[..., 2]
water = (np.abs(t - sea).sum(-1) < 60) | ((b > r + 25) & (b >= g - 8) & (b > 60))
water &= lut < 0
# keep only water joined to the western edge
lab, _ = ndimage.label(water)
west = set(np.unique(lab[:, :4])) - {0}
water = np.isin(lab, list(west))
# Rivers that run into the sea are thin: keep only water within reach of the open sea.
core = ndimage.binary_opening(water, structure=np.ones((3, 3)), iterations=6)
water &= ndimage.binary_dilation(core, iterations=30)

ys, xs = np.mgrid[0:H, 0:W]
sx = (xs - OX) / S
sy = (ys - OY) / S
def line_y(pts, x):
    px, py = zip(*pts)
    return np.interp(x, px, py)
ly = [line_y(L, sx) for L in LINES]
zone = np.full((H, W), -1, np.int32)
for k in range(4):
    top = ly[k]
    bot = ly[k + 1] if k < 3 else np.full_like(sx, BOTTOM)
    zone[water & (sy >= top) & (sy < bot) & (sx <= X_MAX)] = k
# Ocean 5: the sea north of Ocean 1, along the north coast.
north = water & (sy < line_y(LINES[0], sx)) & (sx <= X5_MAX)
# (the island there is its own province and stays land)
zone[north & (zone < 0)] = 4

# Drop disconnected scraps per zone (keep the biggest piece).
for k in range(NZ):
    lab, n = ndimage.label(zone == k)
    if n > 1:
        sizes = np.bincount(lab.ravel())[1:]
        for j in range(1, n + 1):
            if j != int(np.argmax(sizes)) + 1:
                zone[lab == j] = -1

# Sea cut off from its own zone by the sketch lines (e.g. the bay behind a peninsula) joins the zone it touches most.
inside = water & (zone < 0) & (sy >= line_y(LINES[0], sx)) & (sy < BOTTOM) & (sx <= X_MAX)
lab, n = ndimage.label(inside)
for j in range(1, n + 1):
    piece = lab == j
    if piece.sum() < 400:
        continue
    near = zone[ndimage.binary_dilation(piece, iterations=3) & (zone >= 0)]
    if near.size:
        zone[piece] = int(np.bincount(near).argmax())

# Paint, find neighbours and centres.
seas = []
for k in range(NZ):
    m = zone == k
    code[m] = int(HEX[k][1:], 16)
    ring = ndimage.binary_dilation(m, iterations=6)
    touch = np.bincount(lut[ring & (lut >= 0)], minlength=len(P))
    adj = [P[i]["id"] for i in np.nonzero(touch >= 25)[0]]
    cx, cy = (int(round(OX + CENTRES[k][0] * S)), int(round(OY + CENTRES[k][1] * S)))
    if not m[cy, cx]:               # snap to the nearest sea pixel of the zone
        d, (iy, ix) = ndimage.distance_transform_edt(~m, return_indices=True)
        cy, cx = int(iy[cy, cx]), int(ix[cy, cx])
    seas.append({"n": k + 1, "hex": HEX[k], "cx": cx, "cy": cy, "px": int(m.sum()), "adj": adj})
for k, s in enumerate(seas):          # neighbouring zones touch each other
    mk = zone == k
    near = ndimage.binary_dilation(mk, iterations=6)
    s["seas"] = [j + 1 for j in range(NZ) if j != k and (near & (zone == j)).any()]

out = np.stack([(code >> 16) & 255, (code >> 8) & 255, code & 255], -1).astype(np.uint8)
Image.fromarray(out).save(MAP, optimize=True)
json.dump(seas, open(OUT, "w"), indent=1)
for s in seas:
    print(s["n"], s["hex"], "px", s["px"], "centre", s["cx"], s["cy"], "land", len(s["adj"]), "seas", s["seas"])
# preview
prev = Image.open(TERR).convert("RGB").resize((W, H))
pa = np.array(prev)
cols = [(255, 80, 80), (80, 255, 80), (255, 255, 80), (200, 80, 255), (80, 220, 255)]
for k in range(NZ):
    pa[zone == k] = (pa[zone == k] * 0.5 + np.array(cols[k]) * 0.5).astype(np.uint8)
Image.fromarray(pa).crop((0, 0, 2300, 1400)).resize((1150, 700)).save(os.environ.get("PREVIEW", "seas-preview.png"))
