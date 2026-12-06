"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { applyPatch, type Action, type Actor, type ClientMessage, type GameState, type LogEntry, type OnlineUser, type ServerMessage } from "@tdd/rules";

export type Status = "connecting" | "open" | "closed" | "unavailable";

export interface Campaign {
  status: Status;
  state: GameState | null;
  you: Actor;
  log: LogEntry[];
  online: OnlineUser[];
  /** Resolves when the server accepts the action; rejects with its reason. */
  act: (a: Action) => Promise<void>;
  undo: () => Promise<void>;
  loadOlderLog: () => Promise<void>;
}

export function useCampaign(): Campaign {
  const [status, setStatus] = useState<Status>("connecting");
  const [state, setState] = useState<GameState | null>(null);
  const [you, setYou] = useState<Actor>({ role: "spectator" });
  const [log, setLog] = useState<LogEntry[]>([]);
  const [online, setOnline] = useState<OnlineUser[]>([]);
  const ws = useRef<WebSocket | null>(null);
  const seq = useRef(1);
  const pending = useRef(new Map<number, { ok: (v?: unknown) => void; fail: (e: Error) => void }>());

  useEffect(() => {
    let stop = false, retry = 0, timer: ReturnType<typeof setTimeout> | undefined, ping: ReturnType<typeof setInterval> | undefined;
    const connect = () => {
      setStatus("connecting");
      const sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
      ws.current = sock;
      sock.onopen = () => { retry = 0; setStatus("open"); };
      sock.onmessage = (ev) => {
        const m = JSON.parse(ev.data) as ServerMessage;
        switch (m.t) {
          case "state": setState(m.state); setYou(m.you); setLog(m.log); setOnline(m.online); break;
          case "patch": setState((s) => (s ? applyPatch(s, m.patch) : s)); break;
          case "log": setLog((l) => [...m.entries.slice().reverse(), ...l]); break;
          case "logPage": setLog((l) => [...l, ...m.entries]); pending.current.get(m.id)?.ok(); pending.current.delete(m.id); break;
          case "online": setOnline(m.online); break;
          case "ack": pending.current.get(m.id)?.ok(); pending.current.delete(m.id); break;
          case "error":
            if (m.id !== undefined) { pending.current.get(m.id)?.fail(new Error(m.message)); pending.current.delete(m.id); }
            break;
        }
      };
      sock.onclose = (ev) => {
        for (const p of pending.current.values()) p.fail(new Error("Connection lost — try again."));
        pending.current.clear();
        if (stop) return;
        // 1006 right after connecting with no state usually means the campaign is not imported yet.
        setStatus(ev.code === 1006 && retry > 3 ? "unavailable" : "closed");
        timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** retry++));
      };
    };
    connect();
    ping = setInterval(() => ws.current?.readyState === WebSocket.OPEN && ws.current.send(JSON.stringify({ t: "ping" })), 30_000);
    return () => { stop = true; clearTimeout(timer); clearInterval(ping); ws.current?.close(); };
  }, []);

  const send = useCallback((m: Omit<ClientMessage, "id"> & { id?: number }) => new Promise<void>((ok, fail) => {
    const sock = ws.current;
    if (!sock || sock.readyState !== WebSocket.OPEN) return fail(new Error("Not connected."));
    const id = seq.current++;
    pending.current.set(id, { ok: () => ok(), fail });
    sock.send(JSON.stringify({ ...m, id }));
  }), []);

  const act = useCallback((action: Action) => send({ t: "action", action } as ClientMessage), [send]);
  const undo = useCallback(() => send({ t: "undo" } as ClientMessage), [send]);
  const loadOlderLog = useCallback(() => {
    const oldest = log.at(-1)?.id;
    return oldest ? send({ t: "logPage", before: oldest } as ClientMessage) : Promise.resolve();
  }, [log, send]);

  return { status, state, you, log, online, act, undo, loadOlderLog };
}
