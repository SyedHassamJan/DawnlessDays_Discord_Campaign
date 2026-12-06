#!/usr/bin/env python3
"""Shrink the extracted faction emblems (up to 600 px) to 128 px PNGs. Run after scripts/import.mjs."""
import glob
import os

from PIL import Image

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
for f in glob.glob(os.path.join(root, "web", "public", "emblems", "*.png")):
    im = Image.open(f).convert("RGBA")
    im.thumbnail((128, 128), Image.LANCZOS)
    im.save(f, optimize=True)
