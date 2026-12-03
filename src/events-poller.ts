import { EVENT_NOTE, EVENTS_POLL_MS, EVENTS_SETTLE_MS, EVENTS_SYNCED_NOTE } from "./constants.js";
import { fetchEventsSince } from "./devin-events-api.js";
import type { BuilderState, DevinApi, DevinEvent, EventsCursor, SendNote } from "./models.js";

function advance(cursor: EventsCursor, events: DevinEvent[]): EventsCursor {
  const since = Math.max(cursor.since, ...events.map((event) => event.createdAt));
  const earlier = since === cursor.since ? cursor.seen : [];
  const latest = events.filter((event) => event.createdAt === since).map((event) => event.eventId);
  return { since, seen: [...earlier, ...latest] };
}

function eventTime(event: DevinEvent): number {
  const parsed = event.timestamp === undefined ? Number.NaN : Date.parse(event.timestamp);
  return Number.isNaN(parsed) ? event.createdAt * 1000 : parsed;
}

export function startEventsPoller(
  api: DevinApi,
  sessions: () => Map<string, BuilderState>,
  send: SendNote,
  log: (line: string) => void,
): () => void {
  const busy = new Set<string>();
  const cursors = new Map<string, EventsCursor>();
  const syncedStops = new Map<string, number>();

  async function poll(sessionId: string, state: BuilderState): Promise<void> {
    const stopAt = state.events?.stopAt;
    if (stopAt === undefined || syncedStops.get(sessionId) === stopAt) return;
    if (busy.has(sessionId) || Date.now() < stopAt + EVENTS_SETTLE_MS) return;
    busy.add(sessionId);
    const startedAt = Date.now();
    try {
      const cursor = cursors.get(sessionId) ?? state.events?.cursor ?? { since: 0, seen: [] };
      const fetched = await fetchEventsSince(api, sessionId, cursor.since);
      const events = fetched.filter((event) => !cursor.seen.includes(event.eventId));
      const next = advance(cursor, events);
      for (const event of events) send(sessionId, EVENT_NOTE, { time: eventTime(event), event });
      send(sessionId, EVENTS_SYNCED_NOTE, { time: startedAt, cursor: next });
      cursors.set(sessionId, next);
      syncedStops.set(sessionId, stopAt);
    } catch (error) {
      log(`could not read Devin's events for ${sessionId}: ${error}`);
    } finally {
      busy.delete(sessionId);
    }
  }

  const timer = setInterval(() => {
    for (const [sessionId, state] of sessions()) void poll(sessionId, state);
  }, EVENTS_POLL_MS);
  return () => clearInterval(timer);
}
