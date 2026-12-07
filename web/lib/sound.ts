// Interface sounds: a click for buttons, tabs, menus and checkboxes, a lighter tick for the + / − steppers.
// Volume 50 %. Players can mute it (remembered in this browser). Web Audio, so rapid clicks overlap cleanly.
const VOLUME = 0.5;
const FILES = { click: "/sfx/click.mp3", tick: "/sfx/tick.mp3" } as const;
type Name = keyof typeof FILES;

let ctx: AudioContext | null = null;
let gain: GainNode | null = null;
const buffers: Partial<Record<Name, AudioBuffer>> = {};
let loading: Promise<void> | null = null;

export const soundOn = () => typeof localStorage === "undefined" || localStorage.getItem("tdd-sound") !== "off";
export function setSound(on: boolean) {
  localStorage.setItem("tdd-sound", on ? "on" : "off");
}

function load() {
  if (loading) return loading;
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return (loading = Promise.resolve());
  if (!ctx || ctx.state === "closed") {
    ctx = new AC();
    gain = ctx.createGain();
    gain.gain.value = VOLUME;
    gain.connect(ctx.destination);
  }
  loading = Promise.all((Object.keys(FILES) as Name[]).filter((k) => !buffers[k]).map(async (k) => {
    try {
      const r = await fetch(FILES[k]);
      if (!r.ok) throw new Error(`${FILES[k]}: ${r.status}`);
      buffers[k] = await ctx!.decodeAudioData(await r.arrayBuffer());
    } catch (e) { console.warn("Sound not loaded:", e); }
  })).then(() => {
    // A file that failed (slow or dropped connection) is fetched again on the next click instead of staying silent all session.
    if ((Object.keys(FILES) as Name[]).some((k) => !buffers[k])) loading = null;
  });
  return loading;
}

/** Wake the audio context inside the click itself: Safari (iPhone/iPad) only allows it synchronously in a user gesture. */
function unlock() {
  if (ctx && ctx.state !== "running") ctx.resume().catch(() => {});
}

export async function play(name: Name) {
  if (!soundOn()) return;
  const first = load();
  unlock(); // before any await, while the click still counts as a user gesture
  await first;
  if (!ctx || !gain || !buffers[name]) return;
  if (ctx.state === "suspended") await ctx.resume().catch(() => {});
  const src = ctx.createBufferSource();
  src.buffer = buffers[name]!;
  src.connect(gain);
  src.start();
}

const STEPPER = /^[+−\-–]$/;
/** One listener for the whole page: anything a player clicks that is a control makes a sound. Returns an uninstaller. */
export function installSounds() {
  const onClick = (e: MouseEvent) => {
    const el = (e.target as Element | null)?.closest?.("button, .btn, a.btn, select, summary, [role=button], [role=tab], input[type=checkbox], input[type=radio], .search li, .ucard:not(.empty), .ledger-row.go, .army-head.pickable");
    if (!el || (el as HTMLButtonElement).disabled || el.classList.contains("disabled")) return;
    play(STEPPER.test((el.textContent || "").trim()) ? "tick" : "click");
  };
  // Start loading on the first touch so the very first click already has its sound ready.
  const warm = () => { load(); unlock(); window.removeEventListener("pointerdown", warm, true); };
  window.addEventListener("pointerdown", warm, true);
  document.addEventListener("click", onClick, true);
  return () => { document.removeEventListener("click", onClick, true); window.removeEventListener("pointerdown", warm, true); };
}
