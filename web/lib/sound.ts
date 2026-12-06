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
  ctx = new AC();
  gain = ctx.createGain();
  gain.gain.value = VOLUME;
  gain.connect(ctx.destination);
  loading = Promise.all((Object.keys(FILES) as Name[]).map(async (k) => {
    try { buffers[k] = await ctx!.decodeAudioData(await (await fetch(FILES[k])).arrayBuffer()); } catch { /* no sound is fine */ }
  })).then(() => undefined);
  return loading;
}

export async function play(name: Name) {
  if (!soundOn()) return;
  await load();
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
    const el = (e.target as Element | null)?.closest?.("button, .btn, a.btn, select, summary, [role=button], [role=tab], input[type=checkbox], input[type=radio], .search li");
    if (!el || (el as HTMLButtonElement).disabled || el.classList.contains("disabled")) return;
    play(STEPPER.test((el.textContent || "").trim()) ? "tick" : "click");
  };
  // Start loading on the first touch so the very first click already has its sound ready.
  const warm = () => { load(); window.removeEventListener("pointerdown", warm, true); };
  window.addEventListener("pointerdown", warm, true);
  document.addEventListener("click", onClick, true);
  return () => { document.removeEventListener("click", onClick, true); window.removeEventListener("pointerdown", warm, true); };
}
