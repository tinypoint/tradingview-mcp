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
