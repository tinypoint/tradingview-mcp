import { describe, expect, test, vi } from 'vitest';
import CDP from 'chrome-remote-interface';
import { newsSearchInput, searchLoadedNews } from '../src/tools/news.js';
vi.mock('chrome-remote-interface', () => ({default: Object.assign(vi.fn(), {List: vi.fn()})}));
const page = {id:'news',type:'page',url:'https://www.tradingview.com/news-flow/',title:'News'};
describe('news search', () => {
  test('validates query and bounded result count', () => {
    expect(newsSearchInput.parse({query:' Apple ' })).toEqual({query:'Apple', limit:10});
    expect(newsSearchInput.safeParse({query:' ',limit:1}).success).toBe(false);
    expect(newsSearchInput.safeParse({query:'Apple',limit:21}).success).toBe(false);
  });
  test('fails when news target is missing or ambiguous', async () => {
    vi.mocked(CDP.List).mockResolvedValueOnce([] as never).mockResolvedValueOnce([page,page] as never);
    await expect(searchLoadedNews({query:'Apple',limit:1},'localhost',9222)).rejects.toThrow('No TradingView news-flow');
    await expect(searchLoadedNews({query:'Apple',limit:1},'localhost',9222)).rejects.toThrow('Multiple news-flow');
  });
  test('closes connection and propagates page errors', async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    vi.mocked(CDP.List).mockResolvedValueOnce([page] as never);
    vi.mocked(CDP).mockResolvedValueOnce({Runtime:{evaluate:vi.fn().mockResolvedValue({result:{value:{error:'News page is not ready.'}}})},close} as never);
    await expect(searchLoadedNews({query:'Apple',limit:1},'localhost',9222)).rejects.toThrow('not ready');
    expect(close).toHaveBeenCalledOnce();
  });
});
