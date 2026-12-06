import type { Action } from "./actions";
import type { Patch } from "./sync";
import type { Actor, GameState, LogEntry } from "./types";

/** One connected person (tabs of the same login are counted together). */
export interface OnlineUser {
  name: string;
  role: Actor["role"];
  faction: string | null;
  /** Open connections. */
  n: number;
}

/** Client → server over the WebSocket. `id` is echoed back in the matching `ack`/`error`. */
export type ClientMessage =
  | { t: "action"; id: number; action: Action }
  | { t: "undo"; id: number }
  | { t: "logPage"; id: number; before: number }
  | { t: "ping" };

/** Server → client. */
export type ServerMessage =
  | { t: "state"; state: GameState; you: Actor; log: LogEntry[]; online: OnlineUser[] }
  | { t: "patch"; patch: Patch }
  | { t: "log"; entries: LogEntry[] }
  | { t: "logPage"; id: number; entries: LogEntry[] }
  | { t: "ack"; id: number }
  | { t: "error"; id?: number; message: string }
  | { t: "online"; online: OnlineUser[] }
  | { t: "pong" };
