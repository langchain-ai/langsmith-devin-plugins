import { afterEach, describe, expect, it, vi } from "vitest";
import { startEventsPoller } from "../src/events-poller.js";
import { retryAfterMs } from "../src/utils/http.js";
import type { BuilderState, NoteDetails } from "../src/models.js";

const SESSION = "devin-0123456789abcdef0123456789abcdef";
const API = { apiKey: "cog_test", orgId: "org-test" };
const STOP_AT = Date.parse("2026-12-01T21:40:00Z");

function summary(index: number, createdAt: number, type = "devin_message") {
  return { event_id: `event-${index}`, event_type: type, created_at: createdAt };
}

function serve(log: { event_id: string; event_type: string; created_at: number }[]) {
  const requests: URL[] = [];
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input);
    requests.push(url);
    if (url.pathname.endsWith("/details")) {
      const ids = url.searchParams.getAll("event_ids");
      const items = log
        .filter((item) => ids.includes(item.event_id))
        .reverse()
        .map((item) => ({
          ...item,
          contents: {
            message: item.event_id,
            enum: item.event_type === "status_update" ? "blocked" : undefined,
          },
        }));
      return Response.json({ items });
    }
    if (url.pathname.endsWith(SESSION)) {
      return Response.json({ acus_consumed: 1.5, devin_mode: "normal", status: "running" });
    }
    const since = Number(url.searchParams.get("created_after"));
    const offset = Number(url.searchParams.get("after") ?? 0);
    const matching = log.filter((item) => item.created_at >= since);
    const items = matching.slice(offset, offset + 100);
    const hasNext = offset + 100 < matching.length;
    return Response.json({ items, has_next_page: hasNext, end_cursor: String(offset + 100) });
  });
  return requests;
}

function poll(state: BuilderState) {
  const notes: { event: string; details: NoteDetails }[] = [];
  const stop = startEventsPoller(
    API,
    () => new Map([[SESSION, state]]),
    (_sessionId, event, details) => notes.push({ event, details }),
    () => undefined,
  );
  return { notes, stop };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("downloading Devin's events in the worker", () => {
  it("sends every traced event in order across pages, then marks the session synced", async () => {
    vi.useFakeTimers({ now: STOP_AT + 4000 });
    const log = Array.from({ length: 130 }, (_, index) =>
      summary(index, 100 + index, index % 2 ? "devin_message" : "terminal_update"),
    );
    serve(log);
    const { notes, stop } = poll({ turnCount: 0, turns: {}, events: { syncAt: STOP_AT } });
    await vi.advanceTimersByTimeAsync(2000);
    stop();
    const sent = notes.filter((note) => note.event === "DevinEvent");
    expect(sent.map((note) => note.details.event?.eventId)).toEqual(
      log.filter((_, index) => index % 2).map((item) => item.event_id),
    );
    expect(notes.at(-1)).toEqual({
      event: "DevinEventsSynced",
      details: { time: STOP_AT + 6000, cursor: { since: 229, seen: ["event-129"] } },
    });
  });

  it("resumes after its saved place without sending an event twice", async () => {
    vi.useFakeTimers({ now: STOP_AT + 4000 });
    const requests = serve([summary(1, 100), summary(2, 100), summary(3, 100)]);
    const cursor = { since: 100, seen: ["event-1"] };
    const { notes, stop } = poll({ turnCount: 0, turns: {}, events: { syncAt: STOP_AT, cursor } });
    await vi.advanceTimersByTimeAsync(2000);
    stop();
    expect(requests[0]?.searchParams.get("created_after")).toBe("100");
    expect(notes.map((note) => note.details.event?.eventId ?? note.event)).toEqual([
      "event-2",
      "event-3",
      "DevinEventsSynced",
    ]);
    expect(notes.at(-1)?.details.cursor).toEqual({
      since: 100,
      seen: ["event-1", "event-2", "event-3"],
    });
  });

  it("downloads the events that end a turn and show browser and MCP work", async () => {
    vi.useFakeTimers({ now: STOP_AT + 4000 });
    serve([
      summary(1, 100, "status_update"),
      summary(2, 100, "active_app_update"),
      summary(3, 100, "mcp_tool_list"),
      summary(4, 100, "terminal_update"),
    ]);
    const { notes, stop } = poll({ turnCount: 0, turns: {}, events: { syncAt: STOP_AT } });
    await vi.advanceTimersByTimeAsync(2000);
    stop();
    expect(notes.map((note) => note.details.event?.eventId ?? note.event)).toEqual([
      "DevinSession",
      "event-1",
      "event-2",
      "event-3",
      "DevinEventsSynced",
    ]);
  });

  it("keeps reading Devin's events until the builder stops waiting", async () => {
    vi.useFakeTimers({ now: STOP_AT + 4000 });
    const requests = serve([summary(1, 100)]);
    const { stop } = poll({ turnCount: 0, turns: {}, events: { syncAt: STOP_AT } });
    await vi.advanceTimersByTimeAsync(4000);
    stop();
    expect(requests.filter((url) => !url.pathname.endsWith("/details"))).toHaveLength(2);
  });

  it("reads the session's cost once a turn ends and sends it before that turn's events", async () => {
    vi.useFakeTimers({ now: STOP_AT + 4000 });
    serve([summary(1, 100, "devin_message"), summary(2, 100, "status_update")]);
    const { notes, stop } = poll({ turnCount: 0, turns: {}, events: { syncAt: STOP_AT } });
    await vi.advanceTimersByTimeAsync(2000);
    stop();
    expect(notes.map((note) => note.event)).toEqual([
      "DevinSession",
      "DevinEvent",
      "DevinEvent",
      "DevinEventsSynced",
    ]);
    expect(notes[0]?.details.session).toEqual({ acus_consumed: 1.5, devin_mode: "normal" });
  });

  it("skips the session read while a turn is still running", async () => {
    vi.useFakeTimers({ now: STOP_AT + 4000 });
    const requests = serve([summary(1, 100, "devin_message")]);
    const { stop } = poll({ turnCount: 0, turns: {}, events: { syncAt: STOP_AT } });
    await vi.advanceTimersByTimeAsync(2000);
    stop();
    expect(requests.some((url) => url.pathname.endsWith(SESSION))).toBe(false);
  });

  it("waits longer after each failed read of Devin's events", async () => {
    vi.useFakeTimers({ now: STOP_AT + 4000 });
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return new Response("{}", { status: 429 });
    });
    const { stop } = poll({ turnCount: 0, turns: {}, events: { syncAt: STOP_AT } });
    await vi.advanceTimersByTimeAsync(14_000);
    stop();
    expect(calls).toBe(3);
  });

  it("waits as long as Devin's Retry-After asks before reading again", async () => {
    vi.useFakeTimers({ now: STOP_AT + 4000 });
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return new Response("{}", { status: 429, headers: { "Retry-After": "30" } });
    });
    const { stop } = poll({ turnCount: 0, turns: {}, events: { syncAt: STOP_AT } });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(2_000);
    stop();
    expect(calls).toBe(2);
  });

  it("waits no more than a minute even when Retry-After asks for longer", async () => {
    vi.useFakeTimers({ now: STOP_AT + 4000 });
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return new Response("{}", { status: 429, headers: { "Retry-After": "600" } });
    });
    const { stop } = poll({ turnCount: 0, turns: {}, events: { syncAt: STOP_AT } });
    await vi.advanceTimersByTimeAsync(64_000);
    stop();
    expect(calls).toBe(2);
  });

  it("reads Retry-After given as seconds or as a date", () => {
    const now = Date.parse("2026-12-03T00:00:00Z");
    expect(retryAfterMs("30", now)).toBe(30_000);
    expect(retryAfterMs("Thu, 03 Dec 2026 00:00:45 GMT", now)).toBe(45_000);
    expect(retryAfterMs("soon", now)).toBeUndefined();
    expect(retryAfterMs(null, now)).toBeUndefined();
  });

  it("waits for Devin to finish writing a turn's events before reading them", async () => {
    vi.useFakeTimers({ now: STOP_AT });
    const requests = serve([summary(1, 100)]);
    const { stop } = poll({ turnCount: 0, turns: {}, events: { syncAt: STOP_AT } });
    await vi.advanceTimersByTimeAsync(2000);
    expect(requests).toEqual([]);
    await vi.advanceTimersByTimeAsync(2000);
    stop();
    expect(requests).not.toEqual([]);
  });
});
