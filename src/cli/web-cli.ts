import { listNews, getStory } from './news-api.js';
import { fundamentals, calendar, formatData } from './fundamentals.js';
import { economicCalendar, formatEconomic } from './economic-calendar.js';
import { candles } from './candles.js';
import { formatNews } from './news-format.js';

export const PACKAGE_VERSION = '0.1.0';

export const WEB_USAGE = `  tradingview-mcp candles EXCHANGE:SYMBOL TIMEFRAME [count]
                                 read a temporary web chart in Ego Lite (JSON)
  tradingview-mcp news-filter EXCHANGE:SYMBOL [count] [--json|-j]
  tradingview-mcp news-story ID [--json|-j]
  tradingview-mcp fundamentals EXCHANGE:SYMBOL [--json|-j]
  tradingview-mcp calendar economic [--since ISO] [--until ISO] [--json|-j]
  tradingview-mcp calendar earnings EXCHANGE:SYMBOL [--json|-j]`;

const webCommands = new Set(['candles', 'news-filter', 'news-story', 'fundamentals', 'calendar']);

export function isWebCommand(command: string | undefined): boolean {
  return command !== undefined && webCommands.has(command);
}

export async function runWebCommand(args: string[]): Promise<unknown> {
  const [command, value, extra, ...rest] = args;
  if (command === 'fundamentals' && rest.length) throw new Error('Too many arguments.');
  if (command === 'candles') {
    if (!value || !extra || rest.length > 1) throw new Error('Usage: candles EXCHANGE:SYMBOL TIMEFRAME [count]');
    return candles({ symbol: value, timeframe: extra, count: rest[0] === undefined ? undefined : Number(rest[0]) });
  }
  if (command === 'fundamentals') {
    if (!value || extra !== undefined) throw new Error('Usage: fundamentals EXCHANGE:SYMBOL [--json|-j]');
    return fundamentals(value);
  }
  if (command === 'calendar') {
    if (value === 'economic') {
      let since: string | undefined, until: string | undefined;
      for (let i = 2; i < args.length; i++) {
        const flag = args[i];
        if (flag !== '--since' && flag !== '--until') throw new Error('Usage: calendar economic [--since ISO] [--until ISO] [--json|-j]');
        const time = args[++i];
        if (!time || time.startsWith('--')) throw new Error('Missing value for ' + flag);
        if (flag === '--since') since = time; else until = time;
      }
      return economicCalendar(since, until);
    }
    if (value === 'earnings') {if(!extra || rest.length) throw new Error('Usage: calendar earnings EXCHANGE:SYMBOL [--json|-j]');return calendar(extra);}
    if(value === 'dividends' || value === 'ipo')throw new Error('This calendar type is visible in TradingView Desktop but has not yet been implemented.');
    if(value && !extra) return calendar(value);
    throw new Error('Usage: calendar economic [--since ISO] [--until ISO] | calendar earnings EXCHANGE:SYMBOL');
  }
  if (command === 'news-filter' || command === 'news-story') {
    const raw=args.slice(1);
    if(command==='news-story') {
      if (raw.length !== 1 || raw[0]!.startsWith('-')) throw new Error('Usage: news-story ID [--json|-j]');
      return getStory(raw[0]!);
    }
    if(raw.some(x=>x.startsWith('-'))) throw new Error('news-filter no longer supports filters. Usage: news-filter SYMBOL [COUNT] [--json|-j].');
    if(raw.length<1||raw.length>2 || (raw[1] !== undefined && !/^\d+$/.test(raw[1]))) throw new Error('Usage: news-filter SYMBOL [COUNT] [--json|-j]. Keyword and time filters have been removed.');
    return listNews(raw[0]!,raw[1]===undefined?10:Number(raw[1]));
  }
  throw new Error('Unknown web or API command.');
}

export async function formatWebCommand(args: string[]): Promise<string> {
  const [command, kind] = args;
  const json = command !== 'candles' && args.slice(1).some(arg => arg === '--json' || arg === '-j');
  const data = await runWebCommand(json ? args.filter(arg => arg !== '--json' && arg !== '-j') : args);
  if (command === 'candles' || json) return JSON.stringify({ok: true, data}) + '\n';
  if (command === 'calendar' && kind === 'economic') return formatEconomic(data);
  if (command === 'fundamentals' || command === 'calendar') return formatData(command, data);
  return formatNews(command ?? '', data);
}

export function reportCliError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(JSON.stringify({ok: false, error: message}) + '\n');
  process.exitCode = 1;
}
