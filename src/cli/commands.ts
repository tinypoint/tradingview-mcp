import { listNews, getStory } from './news-api.js';
import { fundamentals, calendar } from './fundamentals.js';
import { economicCalendar } from './economic-calendar.js';
import { candles } from './candles.js';
import { CdpClient } from '../connection/cdp.js';
import { TradingViewPage } from '../connection/tradingview.js';
import { chartGetOhlcvInput, chartSetSymbolInput, chartSetTimeframeInput } from '../tools/chart.js';
import { newsInstrumentInput, newsSearchInput, searchInstrumentNews, searchLoadedNews } from '../tools/news.js';
import { CdpConnectOptionsSchema } from '../types.js';

export async function runCommand(args: string[]): Promise<unknown> {
  const [command, value, extra, ...rest] = args;
  if (command !== 'candles' && command !== 'news-filter' && command !== 'news-story' && command !== 'calendar' && rest.length) throw new Error('Too many arguments.');
  const opts = CdpConnectOptionsSchema.parse({host:process.env.TV_MCP_HOST ?? 'localhost', port:Number(process.env.TV_MCP_PORT ?? 9222),targetId:process.env.TV_MCP_TARGET});
  if (command === 'fundamentals') {
    if (!value || extra !== undefined) throw new Error('Usage: fundamentals EXCHANGE:SYMBOL [--json|-j]');
    return fundamentals(value);
  }
  if (command === 'calendar') {
    if (value === 'economic') {
      let since: string | undefined, until: string | undefined, desktop = false;
      for (let i = 2; i < args.length; i++) {
        const flag = args[i];
        if (flag === '--desktop') { desktop = true; continue; }
        if (flag !== '--since' && flag !== '--until') throw new Error('Usage: calendar economic [--desktop] [--since ISO] [--until ISO] [--json|-j]');
        const time = args[++i];
        if (!time || time.startsWith('--')) throw new Error('Missing value for ' + flag);
        if (flag === '--since') since = time; else until = time;
      }
      return economicCalendar(opts.host, opts.port, since, until, desktop);
    }
    if (value === 'earnings') {if(!extra || rest.length) throw new Error('Usage: calendar earnings EXCHANGE:SYMBOL [--json|-j]');return calendar(extra);}
    if(value === 'dividends' || value === 'ipo')throw new Error('This calendar type is visible in TradingView Desktop but has not yet been implemented.');
    if(value && !extra) return calendar(value);
    throw new Error('Usage: calendar economic [--desktop] [--since ISO] [--until ISO] | calendar earnings EXCHANGE:SYMBOL');
  }
  if (command === 'news-filter' || command === 'news-story') {
    const raw=args.slice(1);
    if(command==='news-story') {
      const desktop=raw.includes('--desktop'); const positional=raw.filter(x=>x!=='--desktop');
      if(positional.length!==1 || positional[0]!.startsWith('-')) throw new Error('Usage: news-story ID [--desktop] [--json|-j]');
      return getStory(positional[0]!,desktop,opts.host,opts.port);
    }
    if(raw.some(x=>x.startsWith('-'))) throw new Error('news-filter no longer supports filters or --desktop. Usage: news-filter SYMBOL [COUNT] [--json|-j].');
    if(raw.length<1||raw.length>2 || (raw[1] !== undefined && !/^\d+$/.test(raw[1]))) throw new Error('Usage: news-filter SYMBOL [COUNT] [--json|-j]. Keyword and time filters have been removed.');
    return listNews(raw[0]!,raw[1]===undefined?10:Number(raw[1]),opts.host,opts.port);
  }
  if (command === 'news-instrument') return searchInstrumentNews(newsInstrumentInput.parse({symbol:value, ...(extra === undefined ? {} : {limit:Number(extra)})}),opts.host,opts.port);
  if (command === 'news-search') return searchLoadedNews(newsSearchInput.parse({query:value, ...(extra === undefined ? {} : {limit:Number(extra)})}),opts.host,opts.port);
  const client = new CdpClient(opts);
  try {
    const page = new TradingViewPage(client);
    if (command === 'candles') { if(rest.length>1) throw new Error('Too many arguments.'); return await candles(client,{symbol:value,timeframe:extra,...(rest[0] === undefined ? {} : {count:Number(rest[0])})}); }
    if (command === 'state' && value === undefined) return await page.getChartState();
    if (command === 'ohlcv' && extra === undefined) return {bars:await page.getOhlcv(chartGetOhlcvInput.parse(value === undefined ? {} : {count:Number(value)}).count)};
    if (command === 'set-symbol' && extra === undefined) return {symbol:await page.setSymbol(chartSetSymbolInput.parse({symbol:value}).symbol)};
    if (command === 'set-timeframe' && extra === undefined) return {timeframe:await page.setTimeframe(chartSetTimeframeInput.parse({timeframe:value}).timeframe)};
    throw new Error('Usage: state | ohlcv [count] | set-symbol SYMBOL | set-timeframe TIMEFRAME | news-instrument EXCHANGE:SYMBOL [limit] | news-search QUERY [limit]');
  } finally { await client.close(); }
}
