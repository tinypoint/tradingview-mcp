import CDP from 'chrome-remote-interface';
import { z } from 'zod';
import { classifyTarget, type CdpTarget } from '../connection/cdp.js';

export const newsSearchInput = z.object({
  query: z.string().trim().min(1).max(100).describe('Case-insensitive substring to match against loaded headline titles.'),
  limit: z.number().int().min(1).max(20).default(10),
}).strict();

/** Searches only headline cards currently rendered in the open news-flow page. */
export async function searchLoadedNews(input: z.infer<typeof newsSearchInput>, host: string, port: number) {
  const targets = await CDP.List({ host, port }) as unknown as CdpTarget[];
  const news = targets.filter(t => classifyTarget(t) === 'news');
  if (news.length !== 1) throw new Error(news.length ? 'Multiple news-flow pages open; leave only one open.' : 'No TradingView news-flow page open.');
  const client = await CDP({ host, port, target: news[0]!.id });
  try {
    const expression = `(() => {
      const root = document.querySelector('main, [role="main"]');
      if (!root || document.readyState !== 'complete') return {error:'News page is not ready.'};
      const cards = [...root.querySelectorAll('article[data-qa-id="news-headline-card"]')];
      const items = cards.map(card => {
        const anchor = card.closest('a[href]');
        const title = card.querySelector('[data-qa-id="news-headline-title"]')?.textContent?.trim() || '';
        const provider = card.querySelector('[class*="provider-"]')?.textContent?.trim() || null;
        const time = card.querySelector('relative-time')?.getAttribute('event-time') || null;
        return {title: title.slice(0, 300), url: (anchor?.href || '').slice(0, 2048), provider: provider?.slice(0, 100) || null, time: time?.slice(0, 100) || null};
      }).filter(item => item.title && item.url && item.title.toLocaleLowerCase().includes(${JSON.stringify(input.query.toLocaleLowerCase())}));
      return {scope:'rendered_headlines', loaded:cards.length, items:items.slice(0, ${input.limit})};
    })()`;
    const result = await client.Runtime.evaluate({ expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error('Unable to read news-flow page.');
    const value = result.result.value as { error?: string; scope: string; loaded: number; items: unknown[] } | undefined;
    if (!value || value.error) throw new Error(value?.error ?? 'News page returned no data.');
    return value;
  } finally { await client.close(); }
}

export const newsInstrumentInput = z.object({
  symbol: z.string().trim().regex(/^[A-Za-z0-9_]+:[A-Za-z0-9.!_-]+$/).max(60).describe('TradingView exchange-qualified symbol, e.g. NYSE:CLF.'),
  limit: z.number().int().min(1).max(50).default(10),
  keyword: z.string().trim().max(100).default(''),
}).strict();

/** Navigate the existing news tab to a symbol filter, then collect bounded virtualized cards. */
export async function searchInstrumentNews(input: z.infer<typeof newsInstrumentInput>, host: string, port: number) {
  const targets = await CDP.List({host, port}) as unknown as CdpTarget[];
  const news = targets.filter(t => classifyTarget(t) === 'news');
  if (news.length !== 1) throw new Error(news.length ? 'Multiple news-flow pages open; leave only one open.' : 'No TradingView news-flow page open.');
  const client = await CDP({host, port, target: news[0]!.id});
  try {
    const url = new URL(news[0]!.url);
    url.search = ''; url.searchParams.set('symbol', input.symbol.toUpperCase());
    await client.Page.enable();
    const loaded = client.Page.loadEventFired();
    const navigation = await client.Page.navigate({url:url.toString()});
    if (navigation.errorText) throw new Error(`News page navigation failed: ${navigation.errorText}`);
    await Promise.race([loaded, new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('News page load timed out.')), 15000); timer.unref(); })]);
    const expression = `(async () => {
      const expected = ${JSON.stringify(input.symbol.toUpperCase())};
      const limit = ${input.limit};
      const keyword = ${JSON.stringify(input.keyword.toLocaleLowerCase())};
      if (new URL(location.href).searchParams.get('symbol') !== expected) return {error:'News filter URL does not match requested symbol.'};
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      for (let i=0; i<40 && !document.querySelector('[data-qa-id="news-headline-card"]'); i++) await wait(250);
      const first = document.querySelector('[data-qa-id="news-headline-card"]');
      if (!first) return {error:'No rendered headlines found; page may be empty or still loading.'};
      let scroller = first;
      while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 20 && getComputedStyle(scroller).overflowY === 'auto')) scroller = scroller.parentElement;
      if (!scroller) return {error:'News list scroll container unavailable.'};
      const original = scroller.scrollTop, found = new Map();
      try {
        scroller.scrollTop = 0; await wait(350);
        for (let step=0; step<12; step++) {
          const cards = [...document.querySelectorAll('article[data-qa-id="news-headline-card"]')];
          for (const card of cards) {
            const a=card.closest('a[href]'), title=card.querySelector('[data-qa-id="news-headline-title"]')?.textContent?.trim();
            if (!a || !title) continue;
            const time=card.querySelector('relative-time')?.getAttribute('event-time') || card.querySelector('time')?.getAttribute('datetime') || null;
            const provider=card.querySelector('[class*="provider-"]')?.textContent?.trim() || null;
            found.set(a.href, {title:title.slice(0,300),url:a.href.slice(0,2048),provider:provider?.slice(0,100)||null,time:time?.slice(0,100)||null});
          }
          if (scroller.scrollTop+scroller.clientHeight>=scroller.scrollHeight-2) break;
          scroller.scrollTop += Math.max(200, scroller.clientHeight * 0.8); await wait(400);
        }
      } finally { scroller.scrollTop = original; }
      const matches = [...found.values()].filter(item => item.title.toLocaleLowerCase().includes(keyword));
      return {scope:'instrument_filtered_rendered_pages',symbol:expected,keyword,scanned:found.size,items:matches.slice(0,limit),complete:false};
    })()`;
    const result = await client.Runtime.evaluate({expression, returnByValue:true, awaitPromise:true});
    if (result.exceptionDetails) throw new Error('Unable to read instrument news.');
    const value = result.result.value as {error?:string} | undefined;
    if (!value || value.error) throw new Error(value?.error ?? 'News page returned no data.');
    return value;
  } finally { await client.close(); }
}
