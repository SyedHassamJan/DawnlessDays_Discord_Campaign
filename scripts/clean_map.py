#!/usr/bin/env python3
"""Clean the province colour map and rebuild adjacency from it.

The legacy map.png carries ~2,100 stray specks (mostly single pixels) of province colours far from
their province. The legacy `adj` lists were derived from raw pixel contact, so those specks made
hundreds of false borders (Minas Tirith "bordered" Mirkwood; one province had 87 neighbours).

This script:
  1. reassigns every fragment of a province smaller than FRAGMENT_MAX px to whatever surrounds it
     (real detached parts such as islands are 400+ px and are kept);
  2. rebuilds adjacency: provinces touch, or face each other across a thin drawn line
     (river / border stroke) no wider than GAP px;
  3. writes web/public/map/map.png (cleaned), updates `adj` in data/initial-state.json, and writes
     data/adjacency-report.json listing every link added or removed versus the legacy lists.

Run after scripts/import.mjs:   python scripts/clean_map.py
Needs: numpy, pillow, scipy.
"""
import json
import os
from collections import Counter

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATE = os.path.join(ROOT, "data", "initial-state.json")
MAP = os.path.join(ROOT, "web", "public", "map", "map.png")
REPORT = os.path.join(ROOT, "data", "adjacency-report.json")
FRAGMENT_MAX = 50
GAP = 3
# Links the pixel test cannot see. Cair Andros is a river island: Northern Ithilien is found across
# the stroke, but the west bank (Minas Tirith) lies across a wider stretch of the Anduin.
EXTRA_LINKS = [("Province_390_split_1", "Province_433")]

state = json.load(open(STATE, encoding="utf-8"))
P = state["provinces"]
rgb = np.array(Image.open(MAP).convert("RGB"))
H, W, _ = rgb.shape
code = (rgb[:, :, 0].astype(np.int32) << 16) | (rgb[:, :, 1].astype(np.int32) << 8) | rgb[:, :, 2]

lut = np.full((H, W), -1, dtype=np.int32)
for i, p in enumerate(P):
    lut[code == int(p["hex"][1:], 16)] = i

# 1. Reassign stray fragments to their surroundings (repeat: specks can touch specks).
total = 0
for _ in range(4):
    moved = 0
    for i in range(len(P)):
        lab, n = ndimage.label(lut == i)
        if n < 2:
            continue
        sizes = np.bincount(lab.ravel())[1:]
        keep = int(np.argmax(sizes)) + 1
        for k in range(1, n + 1):
            if k == keep or sizes[k - 1] > FRAGMENT_MAX:
                continue
            frag = lab == k
            ys, xs = np.nonzero(frag)
            y0, y1, x0, x1 = max(0, ys.min() - 1), min(H, ys.max() + 2), max(0, xs.min() - 1), min(W, xs.max() + 2)
            f = frag[y0:y1, x0:x1]
            ring = ndimage.binary_dilation(f, structure=np.ones((3, 3))) & ~f
            around = Counter(zip(lut[y0:y1, x0:x1][ring].tolist(), code[y0:y1, x0:x1][ring].tolist()))
            around = Counter({k2: v for k2, v in around.items() if k2[0] != i}) or around
            (to_label, to_code), _ = around.most_common(1)[0]
            sub_l, sub_c = lut[y0:y1, x0:x1], code[y0:y1, x0:x1]
            sub_l[f] = to_label
            sub_c[f] = to_code
            moved += int(f.sum())
    total += moved
    if not moved:
        break
print(f"reassigned {total} stray pixels")

out = np.stack([(code >> 16) & 255, (code >> 8) & 255, code & 255], axis=-1).astype(np.uint8)
Image.fromarray(out, "RGB").save(MAP, optimize=True)

# 2. Adjacency: direct contact, or across a non-province stroke at most GAP px wide.
pairs = Counter()
for a, b in ((lut[:, :-1], lut[:, 1:]), (lut[:-1, :], lut[1:, :])):
    m = (a >= 0) & (b >= 0) & (a != b)
    pairs.update(zip(np.minimum(a[m], b[m]).tolist(), np.maximum(a[m], b[m]).tolist()))
touch = {k for k, v in pairs.items()}
gap_pairs = Counter()
for d in range(2, GAP + 2):
    for a, b, mid in (
        (lut[:, :-d], lut[:, d:], [lut[:, j:W - d + j] for j in range(1, d)]),
        (lut[:-d, :], lut[d:, :], [lut[j:H - d + j, :] for j in range(1, d)]),
    ):
        m = (a >= 0) & (b >= 0) & (a != b)
        for x in mid:
            m &= x < 0  # everything in between is a stroke, not another province
        gap_pairs.update(zip(np.minimum(a[m], b[m]).tolist(), np.maximum(a[m], b[m]).tolist()))
# A gap link needs a real stretch of facing shore, not a corner.
across = {k for k, v in gap_pairs.items() if v >= 6 and k not in touch}

adj = {p["id"]: set() for p in P}
for x, y in touch | across:
    adj[P[x]["id"]].add(P[y]["id"])
    adj[P[y]["id"]].add(P[x]["id"])

for a, b in EXTRA_LINKS:
    adj[a].add(b)
    adj[b].add(a)

old = {p["id"]: set(p["adj"]) for p in P}
removed = sorted({tuple(sorted((a, b))) for a in old for b in old[a] if b not in adj[a]})
added = sorted({tuple(sorted((a, b))) for a in adj for b in adj[a] if b not in old[a]})
across_named = sorted(tuple(sorted((P[x]["id"], P[y]["id"]))) for x, y in across)
for p in P:
    p["adj"] = sorted(adj[p["id"]])
json.dump(state, open(STATE, "w", encoding="utf-8"), separators=(",", ":"))
json.dump({"removed": removed, "added": added, "acrossStroke": across_named}, open(REPORT, "w", encoding="utf-8"), indent=1)

name = {p["id"]: p["name"] for p in P}
lonely = [f"{p['id']} ({p['name']})" for p in P if p["playable"] and not p["adj"]]
print(f"links: {sum(len(v) for v in old.values()) // 2} legacy -> {sum(len(v) for v in adj.values()) // 2} clean "
      f"({len(removed)} removed, {len(added)} added, {len(across)} across a river/stroke)")
print("most neighbours now:", sorted(((len(v), name[k]) for k, v in adj.items()), reverse=True)[:5])
print("no neighbours:", lonely)
