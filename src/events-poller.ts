import {
  EVENT_NOTE,
  EVENTS_BACKOFF_MAX_MS,
  EVENTS_POLL_MS,
  EVENTS_SETTLE_MS,
  EVENTS_SYNCED_NOTE,
  SESSION_NOTE,
  STATUS_EVENT,
  TURN_END_STATUSES,
} from "./constants.js";
import { DevinApiError, fetchEventsSince, fetchSession } from "./devin-events-api.js";
import type { BuilderState, DevinApi, DevinEvent, EventsCursor, SendNote } from "./models.js";

function advance(cursor: EventsCursor, events: DevinEvent[]): EventsCursor {
  const since = Math.max(cursor.since, ...events.map((event) => event.createdAt));
  const earlier = since === cursor.since ? cursor.seen : [];
  const latest = events.filter((event) => event.createdAt === since).map((event) => event.eventId);
  return { since, seen: [...earlier, ...latest] };
}

function endsATurn(event: DevinEvent): boolean {
  return event.type === STATUS_EVENT && TURN_END_STATUSES.has(event.enum ?? "");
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
  const backoffs = new Map<string, { until: number; delay: number }>();

  async function poll(sessionId: string, state: BuilderState): Promise<void> {
    const syncAt = state.events?.syncAt;
    if (syncAt === undefined || busy.has(sessionId) || Date.now() < syncAt + EVENTS_SETTLE_MS)
      return;
    const backoff = backoffs.get(sessionId);
    if (backoff !== undefined && Date.now() < backoff.until) return;
    busy.add(sessionId);
    const startedAt = Date.now();
    try {
      const cursor = cursors.get(sessionId) ?? state.events?.cursor ?? { since: 0, seen: [] };
      const fetched = await fetchEventsSince(api, sessionId, cursor.since);
      const events = fetched.filter((event) => !cursor.seen.includes(event.eventId));
      const next = advance(cursor, events);
      if (events.some(endsATurn)) {
        const session = await fetchSession(api, sessionId).catch(() => undefined);
        if (session !== undefined) send(sessionId, SESSION_NOTE, { time: startedAt, session });
      }
      for (const event of events) send(sessionId, EVENT_NOTE, { time: eventTime(event), event });
      send(sessionId, EVENTS_SYNCED_NOTE, { time: startedAt, cursor: next });
      cursors.set(sessionId, next);
      backoffs.delete(sessionId);
    } catch (error) {
      const doubled = (backoff?.delay ?? EVENTS_POLL_MS) * 2;
      const asked = error instanceof DevinApiError ? (error.retryAfterMs ?? 0) : 0;
      const delay = Math.min(Math.max(doubled, asked), EVENTS_BACKOFF_MAX_MS);
      backoffs.set(sessionId, { until: Date.now() + delay, delay });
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
