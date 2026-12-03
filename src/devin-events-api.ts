import {
  DEVIN_API_URL,
  DEVIN_KEY_REJECTED_STATUSES,
  EVENT_DETAILS_BATCH,
  EVENTS_PAGE_SIZE,
  EVENTS_REQUEST_TIMEOUT_MS,
  TRACED_EVENT_TYPES,
} from "./constants.js";
import type {
  DevinApi,
  DevinEvent,
  EventDetails,
  EventDetailsPage,
  EventPage,
  EventSummary,
} from "./models.js";

async function getJson<T>(api: DevinApi, url: string): Promise<T> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${api.apiKey}` },
    signal: AbortSignal.timeout(EVENTS_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Devin's API answered HTTP ${response.status}`);
  return (await response.json()) as T;
}

export async function devinRejectsKey(api: DevinApi): Promise<boolean> {
  try {
    const response = await fetch(`${DEVIN_API_URL}/organizations/${api.orgId}/sessions?first=1`, {
      headers: { Authorization: `Bearer ${api.apiKey}` },
      signal: AbortSignal.timeout(EVENTS_REQUEST_TIMEOUT_MS),
    });
    return DEVIN_KEY_REJECTED_STATUSES.has(response.status);
  } catch {
    return false;
  }
}

async function listEvents(api: DevinApi, base: string, since: number): Promise<EventSummary[]> {
  const listed: EventSummary[] = [];
  let after: string | undefined;
  do {
    const query = new URLSearchParams({
      first: String(EVENTS_PAGE_SIZE),
      created_after: String(since),
    });
    if (after !== undefined) query.set("after", after);
    const page = await getJson<EventPage>(api, `${base}?${query}`);
    listed.push(...page.items);
    after = page.has_next_page ? (page.end_cursor ?? undefined) : undefined;
  } while (after !== undefined);
  return listed;
}

export async function fetchEventsSince(
  api: DevinApi,
  sessionId: string,
  since: number,
): Promise<DevinEvent[]> {
  const base = `${DEVIN_API_URL}/organizations/${api.orgId}/sessions/${sessionId}/events`;
  const wanted = (await listEvents(api, base, since)).filter((item) =>
    TRACED_EVENT_TYPES.has(item.event_type),
  );
  const details = new Map<string, EventDetails>();
  for (let start = 0; start < wanted.length; start += EVENT_DETAILS_BATCH) {
    const ids = wanted.slice(start, start + EVENT_DETAILS_BATCH).map((item) => item.event_id);
    const query = new URLSearchParams(ids.map((id) => ["event_ids", id]));
    const page = await getJson<EventDetailsPage>(api, `${base}/details?${query}`);
    for (const item of page.items) details.set(item.event_id, item);
  }
  return wanted.flatMap((item) => {
    const found = details.get(item.event_id);
    if (found === undefined) return [];
    const event = { ...found.contents, eventId: item.event_id, createdAt: item.created_at };
    return [{ ...event, type: item.event_type } as DevinEvent];
  });
}
