import { describe, expect, test } from 'vitest';
import { classifyTarget, selectChartTarget, type CdpTarget } from '../src/connection/cdp.js';
const target = (id: string, url: string): CdpTarget => ({ id, url, title: 'TradingView', type: 'page' });
const chart = target('chart', 'https://cn.tradingview.com/chart/layout/');
const news = target('news', 'https://cn.tradingview.com/news-flow/');
describe('chart target selection', () => {
  test('distinguishes news and selects the chart regardless of list order', () => {
    expect(classifyTarget(news)).toBe('news');
    expect(selectChartTarget([news, chart])).toEqual(chart);
    expect(selectChartTarget([chart, news])).toEqual(chart);
  });
  test('fails closed on missing and ambiguous charts and permits explicit chart selection', () => {
    const second = target('second', 'https://www.tradingview.com/chart/other/');
    expect(() => selectChartTarget([news])).toThrow('No TradingView chart');
    expect(() => selectChartTarget([chart, second])).toThrow('Multiple TradingView chart');
    expect(selectChartTarget([chart, second], 'second')).toEqual(second);
    expect(() => selectChartTarget([news, chart], 'news')).toThrow('not a TradingView chart');
    expect(() => selectChartTarget([chart], 'missing')).toThrow('No CDP target');
  });
  test('rejects lookalike hosts and non-page targets', () => {
    expect(classifyTarget(target('fake', 'https://tradingview.com.evil.test/chart/a'))).toBe('other');
    expect(classifyTarget({ ...chart, type: 'worker' })).toBe('other');
  });
});
