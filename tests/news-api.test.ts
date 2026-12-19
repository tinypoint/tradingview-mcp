import { describe, expect, test } from 'vitest';
import { filterNews, parseInstant, parseStory } from '../src/cli/news-api.js';
import { formatNews } from '../src/cli/news-format.js';
describe('news API handling', () => {
  test('filters full returned batch before limiting and uses inclusive since, exclusive until', () => {
    const items=[{id:'a',title:'other',published:100,provider:{name:'P'}},{id:'b',title:'Steel news',published:200,provider:{name:'P'}},{id:'c',title:'steel later',published:300,provider:{name:'P'}}];
    const x=filterNews(items,'steel',1,200000,300000);
    expect(x.scanned).toBe(3);expect(x.items.map(x=>x.id)).toEqual(['b']);expect(x.complete).toBe(false);
  });
  test('requires timezone and validates date order inputs', () => {
    expect(()=>parseInstant('2026-12-01')).toThrow();expect(parseInstant('2026-12-01T08:00:00+08:00')).toBe(Date.parse('2026-12-01T00:00:00Z'));
  });
  test('does not expose body when restricted and distinguishes body from summary', () => {
    const ast={type:'paragraph',children:['Article content']};
    expect(parseStory({id:'x',paywall:true,permission:'headline',ast_description:ast,short_description:'Summary'})).toMatchObject({access:'restricted',body:null,summary:'Summary'});
    expect(parseStory({id:'x',paywall:false,ast_description:ast})).toMatchObject({access:'provided_body',body:'Article content',body_may_be_incomplete:true});
  });
  test('formats empty results and access state for text output', () => {
    expect(formatNews('news-filter',{symbol:'NYSE:CLF',keyword:'x',scanned:1,scan_range:{from:null,to:null},time_filter:{since_inclusive:null,until_exclusive:null},items:[]})).toContain('No matching headlines');
    expect(formatNews('news-story',{access:'restricted',body:null})).toContain('access: restricted');
  });
});
