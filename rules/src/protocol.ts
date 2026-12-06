import type { Action } from "./actions";
import type { Patch } from "./sync";
import type { Actor, GameState, LogEntry } from "./types";

/** Client → server over the WebSocket. `id` is echoed back in the matching `ack`/`error`. */
export type ClientMessage =
  | { t: "action"; id: number; action: Action }
  | { t: "undo"; id: number }
  | { t: "logPage"; id: number; before: number }
  | { t: "ping" };

/** Server → client. */
export type ServerMessage =
  | { t: "state"; state: GameState; you: Actor; log: LogEntry[]; online: string[] }
  | { t: "patch"; patch: Patch }
  | { t: "log"; entries: LogEntry[] }
  | { t: "logPage"; id: number; entries: LogEntry[] }
  | { t: "ack"; id: number }
  | { t: "error"; id?: number; message: string }
  | { t: "online"; online: string[] }
  | { t: "pong" };
