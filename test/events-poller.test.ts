import { afterEach, describe, expect, it, vi } from "vitest";
import { startEventsPoller } from "../src/events-poller.js";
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
        .map((item) => ({ ...item, contents: { message: item.event_id } }));
      return Response.json({ items });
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
    const { notes, stop } = poll({ turnCount: 0, turns: {}, events: { stopAt: STOP_AT } });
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
    const { notes, stop } = poll({ turnCount: 0, turns: {}, events: { stopAt: STOP_AT, cursor } });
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

  it("waits for Devin to finish writing a turn's events before reading them", async () => {
    vi.useFakeTimers({ now: STOP_AT });
    const requests = serve([summary(1, 100)]);
    const { stop } = poll({ turnCount: 0, turns: {}, events: { stopAt: STOP_AT } });
    await vi.advanceTimersByTimeAsync(2000);
    expect(requests).toEqual([]);
    await vi.advanceTimersByTimeAsync(2000);
    stop();
    expect(requests).not.toEqual([]);
  });
});
