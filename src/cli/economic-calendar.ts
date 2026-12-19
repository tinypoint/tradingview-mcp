import { pageGate, readEgoPage } from './ego-page.js';

const calendarUrl = 'https://www.tradingview.com/economic-calendar/';
const readCalendar = String.raw`() => {
  ${pageGate}
  const gate = pageGate();
  if (gate) return { status: gate };
  if (location.origin !== 'https://www.tradingview.com' || location.pathname !== '/economic-calendar/') return { status: 'unexpected_page' };
  const rows = [...document.querySelectorAll('[data-name="economic-calendar-item"]')];
  const events = rows.map(row => {
    const values = [...row.querySelectorAll('[class*="values-"] > [class*="value-"]')].map(v => v.innerText.trim().replace(/\s+/g,' '));
    return {
      time: row.querySelector('time')?.getAttribute('datetime') ?? null,
      title: row.querySelector('[class*="titleText-"]')?.innerText?.trim() ?? null,
      country: row.getAttribute('data-country'), category: row.getAttribute('data-category'),
      importance: row.querySelector('[class*="importanceIcon-"]')?.getAttribute('title') ?? null,
      actual: values[0] ?? null, forecast: values[1] ?? null, prior: values[2] ?? null,
    };
  });
  const body = document.body?.innerText || '';
  return {
    status: events.length && events.every(e => e.time && e.title) ? 'ready' : 'loading',
    url: location.href.split('?')[0], countries: new URL(location.href).searchParams.get('countries'),
    pageTimezone: body.match(/UTC[+-]\d{1,2}(?::\d{2})?/)?.[0] ?? null,
    pagePeriod: body.match(/[A-Z][a-z]{2} \d{1,2} — [A-Z][a-z]{2} \d{1,2}, \d{4}/)?.[0] ?? null,
    events,
  };
}`;

type Event = { time: string; title: string; country?: string | null; category?: string | null;
  importance?: string | null; actual?: string | null; forecast?: string | null; prior?: string | null };
type CalendarPage = { status?: string; url?: string; countries?: string | null; pageTimezone?: string | null;
  pagePeriod?: string | null; events?: Array<Partial<Event>> };

export function instant(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error('Calendar times must be ISO 8601 timestamps with Z or an explicit offset.');
  }
  return Date.parse(value);
}

function bounds(since?: string, until?: string) {
  const start = instant(since), end = instant(until);
  if (start !== undefined && end !== undefined && start >= end) throw new Error('Calendar --since must precede --until.');
  return { start, end };
}

export function selectEconomic(raw: CalendarPage | null, since?: string, until?: string) {
  const { start, end } = bounds(since, until);
  if (raw?.status === 'login' || raw?.status === 'verification') throw new Error('TradingView requires sign-in or verification. Complete it in Ego Lite before retrying.');
  if (raw?.status === 'restricted' || raw?.status === 'unexpected_page') throw new Error('TradingView calendar was blocked by a dialog or did not reach the expected page.');
  if (!raw || !Array.isArray(raw.events) || raw.events.length === 0) {
    throw new Error('No readable economic event rows on the TradingView calendar page. The view may be empty, loading or unavailable.');
  }
  const valid = raw.events.filter((e): e is Event => typeof e.time === 'string' && Number.isFinite(Date.parse(e.time)) && typeof e.title === 'string' && e.title.length > 0);
  if (valid.length !== raw.events.length) throw new Error('Calendar page rows are incomplete or changed; cannot safely interpret them.');
  const times = valid.map(e => Date.parse(e.time));
  return {
    type: 'economic', source: 'TradingView web economic calendar page (Ego Lite)',
    access: 'existing Ego Lite page context; account or permission not independently verified', source_url: raw.url, retrieved_at: new Date().toISOString(), timezone: 'UTC',
    page_timezone: raw.pageTimezone ?? null, page_filters: { countries: raw.countries ?? null, other: 'Existing category, importance and week filters apply; inspect the page.' },
    page_period: raw.pagePeriod ?? null, loaded_count: valid.length,
    loaded_range: { from: new Date(Math.min(...times)).toISOString(), to: new Date(Math.max(...times)).toISOString() },
    time_filter: { since_inclusive: since ?? null, until_exclusive: until ?? null }, complete: false,
    limitations: 'Only currently loaded page rows are read; filters and page virtualization may exclude events. A zero match does not prove no events exist.',
    events: valid.filter(event => {
      const time = Date.parse(event.time);
      return (start === undefined || time >= start) && (end === undefined || time < end);
    }),
  };
}

export async function economicCalendar(since?: string, until?: string) {
  bounds(since, until);
  const raw = await readEgoPage<CalendarPage & { status: string }>('economic calendar', calendarUrl, readCalendar);
  return selectEconomic(raw, since, until);
}

export function formatEconomic(value: unknown): string {
  const data = value as ReturnType<typeof selectEconomic>;
  const rows = data.events.map(e => `${e.time} · ${e.country ?? '?'} · ${e.title} · ${e.importance ?? '?'} · actual ${e.actual ?? 'unavailable'} · forecast ${e.forecast ?? 'unavailable'} · prior ${e.prior ?? 'unavailable'}`);
  return [
    `Economic calendar · ${data.source} · UTC · loaded ${data.loaded_count} · range ${data.loaded_range.from} to ${data.loaded_range.to} · complete: false`,
    `Page week: ${data.page_period ?? 'unknown'}; page timezone: ${data.page_timezone ?? 'unknown'}; existing page filters apply.`,
    `Filter: since inclusive ${data.time_filter.since_inclusive ?? 'none'}, until exclusive ${data.time_filter.until_exclusive ?? 'none'}`,
    ...(rows.length ? rows : ['No matches among loaded rows.']), data.limitations, '',
  ].join('\n');
}
