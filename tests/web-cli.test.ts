import { afterEach, describe, expect, test, vi } from 'vitest';

const { readEgoPage } = vi.hoisted(() => ({ readEgoPage: vi.fn() }));
vi.mock('../src/cli/ego-page.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/cli/ego-page.js')>(), readEgoPage,
}));

import { getStory } from '../src/cli/news-api.js';
import { runCommand } from '../src/cli/commands.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  readEgoPage.mockReset();
});

const id = 'provider:article:0';
const story = { id, title: 'Headline', short_description: 'Summary', story_path: '/news/provider:article:0/' };

function mockStory(fields: object) {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...story, ...fields })));
}

describe('TradingView web CLI', () => {
  test('does not start a browser when the API provides body text', async () => {
    mockStory({ ast_description: { type: 'p', children: ['Article body'] } });
    expect(await getStory(id)).toMatchObject({ access: 'provided_body', body: 'Article body' });
    expect(readEgoPage).not.toHaveBeenCalled();
  });

  test.each(['Headline', 'Summary'])('recognizes API-only %s and reads the same article through Ego Lite', async text => {
    mockStory({ ast_description: { type: 'p', children: [text] } });
    readEgoPage.mockResolvedValue({ status: 'visible', body: 'Verified page text' });
    expect(await getStory(id)).toMatchObject({
      access: 'no_body', body: null, summary: 'Summary', page_source: 'ego_lite', page_body: 'Verified page text',
    });
    expect(readEgoPage.mock.calls[0]?.[1]).toBe('https://www.tradingview.com/news/provider:article:0/');
  });

  test.each(['login', 'verification', 'restricted', 'partial', 'unexpected_page'])('withholds page text when the page reports %s', async status => {
    mockStory({ permission: 'headline', paywall: true, ast_description: 'API-only data' });
    readEgoPage.mockResolvedValue({ status, body: 'Unreadable text' });
    expect(await getStory(id)).toMatchObject({
      access: 'restricted', permission: 'headline', body: null, page_body: null,
    });
  });

  test('keeps API data if the trusted page is unavailable and never browses an unsafe path', async () => {
    mockStory({});
    readEgoPage.mockRejectedValue(new Error('Browser timed out'));
    expect(await getStory(id)).toMatchObject({ summary: 'Summary', page_access: 'unavailable', page_body: null });
    readEgoPage.mockClear();
    mockStory({ story_path: '/news/../chart/' });
    expect(await getStory(id)).toMatchObject({ page_access: 'unavailable', page_body: null });
    expect(readEgoPage).not.toHaveBeenCalled();
  });

  test('uses the web calendar and validates date bounds before touching the browser', async () => {
    readEgoPage.mockResolvedValue({ status: 'ready', events: [{ time: '2026-12-18T13:30:00Z', title: 'CPI' }] });
    await expect(runCommand(['calendar', 'economic', '--until', '2026-12-18T13:30:00Z'])).resolves.toMatchObject({
      loaded_count: 1, timezone: 'UTC', complete: false, events: [],
    });
    expect(readEgoPage.mock.calls[0]?.[1]).toBe('https://www.tradingview.com/economic-calendar/');
    await expect(runCommand(['calendar', 'economic', '--since', 'bad'])).rejects.toThrow('explicit offset');
    expect(readEgoPage).toHaveBeenCalledOnce();
  });

  test('reads loaded candles in Ego even when desktop CDP configuration is invalid', async () => {
    vi.stubEnv('TV_MCP_PORT', 'unused');
    readEgoPage.mockResolvedValue({
      status: 'ready', actual: 'NYSE:PAGS', displayed: 'BATS_DLY:PAGS', interval: 'D',
      loaded: 2, rows: [[1, 7.5, 7.59, 7.32, 7.34, 100], [2, 7.34, 7.4, 7.3, 7.35, null]],
      exchange: 'Cboe One', session: 'regular', delay: 900,
    });
    await expect(runCommand(['candles', 'NYSE:PAGS', '1d', '5000'])).resolves.toMatchObject({
      requested: { symbol: 'NYSE:PAGS', timeframe: '1d', count: 5000 },
      actual: { symbol: 'NYSE:PAGS', displayedSymbol: 'BATS_DLY:PAGS', timeframe: '1d' },
      loaded_count: 2, count: 2, complete: false, missing_volume_count: 1,
      range: { from: '1970-01-01T00:00:01.000Z', to: '1970-01-01T00:00:02.000Z' },
      bars: [{ open: 7.5, volume: 100 }, { open: 7.34, volume: 0 }],
      market_data: { exchange: 'Cboe One', session: 'regular', delay_seconds: 900 },
    });
    expect(readEgoPage.mock.calls[0]?.[1]).toBe('https://s.tradingview.com/widgetembed/?symbol=NYSE%3APAGS&interval=D&style=1');
  });

  test('rejects mismatched candle snapshots and validates count before browser launch', async () => {
    readEgoPage.mockResolvedValue({ status: 'ready', actual: 'NASDAQ:ABC', interval: '5', loaded: 1,
      rows: [[1, 7, 8, 7, 8, 100]] });
    await expect(runCommand(['candles', 'NYSE:ABC', '5m', '1'])).rejects.toThrow('inconsistent');
    await expect(runCommand(['candles', 'NASDAQ:ABC', '5m', '5001'])).rejects.toThrow();
    expect(readEgoPage).toHaveBeenCalledOnce();
  });
});
