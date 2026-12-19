import { z } from 'zod';
import { TIMEFRAME_TO_TV, TimeframeSchema } from '../types.js';
import { pageGate, readEgoPage } from './ego-page.js';

const chartUrl = 'https://s.tradingview.com/widgetembed/';
const schema = z.object({
  symbol: z.string().trim().regex(/^[A-Za-z0-9_]+:[A-Za-z0-9.!_-]+$/).max(60),
  timeframe: TimeframeSchema,
  count: z.number().int().min(1).max(5000).default(100),
});

// The public widget is independent of the user's saved TradingView layouts.
const readCandles = String.raw`({symbol, resolution, count}) => {
  ${pageGate}
  const gate = pageGate();
  if (gate) return {status: gate};
  if (location.origin !== 'https://s.tradingview.com' || location.pathname !== '/widgetembed/') {
    return {status: 'unexpected_page'};
  }
  const widget = window.chartWidget;
  let series;
  try {
    series = widget?.model?.()?.mainSeries?.();
  } catch {
    // The widget can exist before its chart model is initialized.
    return {status: 'loading'};
  }
  if (!series || series.isLoading?.() !== false) return {status: 'loading'};
  if (series.isFailed?.()) return {status: 'unavailable_symbol'};
  if (series.isCompleted?.() !== true) return {status: 'loading'};
  const actual = series.proSymbol?.();
  const displayed = widget.getSymbol?.();
  const interval = series.interval?.();
  if (actual !== symbol || typeof displayed !== 'string' || displayed.split(':').at(-1) !== symbol.split(':').at(-1) ||
      interval !== resolution || widget.getResolution?.() !== resolution || series.style?.() !== 1) {
    return {status: 'chart_mismatch'};
  }
  const data = series.bars?.();
  const loaded = data?.size?.();
  if (!Number.isSafeInteger(loaded) || loaded < 1 || typeof data.each !== 'function') {
    return {status: 'no_bars'};
  }
  const rows = [];
  const skip = Math.max(0, loaded - count);
  let seen = 0;
  data.each((_index, values) => {
    if (seen++ >= skip) rows.push(Array.isArray(values) ? values.slice(0, 6) : null);
  });
  if (seen !== loaded) return {status: 'unreadable_bars'};
  const info = series.symbolInfo?.();
  const delay = info?.delay;
  return {
    status: 'ready', actual, displayed, interval, rows, loaded,
    exchange: typeof info?.exchange === 'string' ? info.exchange : null,
    session: typeof info?.subsession_id === 'string' ? info.subsession_id : null,
    delay: Number.isFinite(delay) && delay > 0 ? delay : null,
  };
}`;

type CandlePage = { status: string } | {
  status: 'ready'; actual: string; displayed: string; interval: string;
  rows: unknown[]; loaded: number; exchange: string | null; session: string | null; delay: number | null;
};

const errors: Record<string, string> = {
  login: 'TradingView requires sign-in. Complete it in Ego Lite before retrying.',
  verification: 'TradingView requires verification. Complete it in Ego Lite before retrying.',
  restricted: 'A dialog blocks the TradingView chart.',
  unexpected_page: 'Ego Lite did not reach the expected TradingView chart widget.',
  unavailable_symbol: 'TradingView did not provide this symbol in its public chart widget. Check its listing and data availability.',
  chart_mismatch: 'The chart did not resolve to the exact requested listing, timeframe and candle type.',
  no_bars: 'TradingView did not provide readable bars for the requested chart.',
  unreadable_bars: 'TradingView returned an inconsistent chart data snapshot.',
};

export async function candles(args: unknown) {
  const { symbol, timeframe, count } = schema.parse(args);
  const requestedSymbol = symbol.toUpperCase();
  const resolution = TIMEFRAME_TO_TV[timeframe];
  const url = new URL(chartUrl);
  url.search = new URLSearchParams({ symbol: requestedSymbol, interval: resolution, style: '1' }).toString();
  const page = await readEgoPage<CandlePage>('candles', url.href, readCandles,
    { symbol: requestedSymbol, resolution, count }, { returnOnReady: true });
  if (page.status !== 'ready' || !('rows' in page)) {
    throw new Error(errors[page.status] ?? 'Timed out waiting for the requested TradingView chart and loaded candles.');
  }
  if (page.actual !== requestedSymbol || page.interval !== resolution || !Array.isArray(page.rows) ||
      !Number.isSafeInteger(page.loaded) || page.loaded < 1 || page.rows.length !== Math.min(count, page.loaded)) {
    throw new Error(errors.unreadable_bars);
  }
  let previousTime = -Infinity;
  let missingVolume = 0;
  const bars = page.rows.map(row => {
    if (!Array.isArray(row)) throw new Error(errors.unreadable_bars);
    const [seconds, open, high, low, close, volume] = row;
    const time = new Date(seconds * 1000);
    if (![seconds, open, high, low, close].every(Number.isFinite) || !Number.isFinite(time.getTime()) ||
        seconds <= previousTime || (volume != null && !Number.isFinite(volume))) throw new Error(errors.unreadable_bars);
    previousTime = seconds;
    if (volume == null) missingVolume++;
    return { time: time.toISOString(), open, high, low, close, volume: volume ?? 0 };
  });
  return {
    requested: { symbol, timeframe, count },
    actual: { symbol: page.actual, displayedSymbol: page.displayed, timeframe },
    count: bars.length,
    range: { from: bars[0]?.time ?? null, to: bars.at(-1)?.time ?? null },
    bars,
    source: 'TradingView public chart widget (Ego Lite)',
    source_url: url.href,
    market_data: { exchange: page.exchange, session: page.session, delay_seconds: page.delay },
    loaded_count: page.loaded,
    missing_volume_count: missingVolume,
    complete: false,
  };
}
