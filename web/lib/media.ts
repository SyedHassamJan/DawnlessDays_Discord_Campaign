"use client";

/**
 * Shrink a picture in the browser (longest side ≤ max px) and re-encode it as WebP, or PNG where the
 * browser cannot write WebP. Re-drawing also strips anything hidden in the original file.
 */
export async function shrinkImage(file: File, max: number): Promise<Blob> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error("Use a PNG, JPEG, WebP or GIF picture.");
  const bmp = await createImageBitmap(file).catch(() => { throw new Error("Could not read that picture."); });
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(bmp.width * scale));
  cv.height = Math.max(1, Math.round(bmp.height * scale));
  const g = cv.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, 0, 0, cv.width, cv.height);
  const as = (type: string, q?: number) => new Promise<Blob | null>((ok) => cv.toBlob(ok, type, q));
  const webp = await as("image/webp", 0.9);
  if (webp && webp.type === "image/webp") return webp;
  const png = await as("image/png");
  if (!png) throw new Error("Could not convert that picture.");
  return png;
}

/** Upload a picture (GM only). Returns its /media/<id> address. */
export async function uploadImage(file: File, max: number): Promise<string> {
  const blob = await shrinkImage(file, max);
  const r = await fetch("/api/admin/media", { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
  const j = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!r.ok || !j.url) throw new Error(j.error || `Upload failed (${r.status})`);
  return j.url;
}

const WORDS = [
  "amber", "anvil", "arrow", "ash", "banner", "beacon", "birch", "blade", "bramble", "bridge", "candle", "cedar", "cinder", "cliff",
  "comet", "copper", "crown", "dawn", "drake", "dune", "eagle", "ember", "falcon", "fern", "flint", "forge", "frost", "gale",
  "garnet", "glade", "granite", "harbor", "hawk", "hearth", "helm", "heron", "hollow", "iron", "ivory", "jade", "lantern", "larch",
  "marble", "meadow", "mist", "moss", "oak", "onyx", "otter", "pine", "quarry", "raven", "reed", "ridge", "river", "rowan",
  "saber", "shield", "silver", "slate", "spear", "spruce", "stone", "storm", "summit", "thistle", "thorn", "tide", "torch", "tower",
  "valley", "willow", "wolf", "wren",
];
/** A readable random password, e.g. "raven-forge-thistle-482". */
export function makePassword() {
  const r = crypto.getRandomValues(new Uint32Array(4));
  return `${WORDS[r[0] % WORDS.length]}-${WORDS[r[1] % WORDS.length]}-${WORDS[r[2] % WORDS.length]}-${100 + (r[3] % 900)}`;
}
