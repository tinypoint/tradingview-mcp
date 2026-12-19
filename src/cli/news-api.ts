import { readWebStory } from './story-page.js';
import { z } from 'zod';

export const symbolSchema=z.string().trim().regex(/^[A-Za-z0-9_]+:[A-Za-z0-9.!_-]+$/).max(60);
export function filterNews(items: any[], limit: number) {
  const times=items.map(x=>Number(x.published)*1000).filter(Number.isFinite);
  const selected=items.filter(x=>typeof x.title==='string' && Number.isFinite(Number(x.published)));
  return {scanned:items.length,scan_range:{from:times.length?new Date(Math.min(...times)).toISOString():null,to:times.length?new Date(Math.max(...times)).toISOString():null},complete:false,items:selected.slice(0,limit).map(x=>({id:x.id,title:x.title,published:new Date(Number(x.published)*1000).toISOString(),provider:x.provider?.name??null,paywall:x.paywall??null,url:x.storyPath ? new URL(x.storyPath,'https://www.tradingview.com').href : null}))};
}
async function getJson(url: URL): Promise<any> {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('News service returned HTTP ' + response.status + '.');
  return response.json();
}
export async function listNews(symbol:string, limit:number) {
  symbolSchema.parse(symbol);z.number().int().min(1).max(50).parse(limit);
  const url=new URL('https://news-mediator.tradingview.com/news-flow/v2/news');url.searchParams.append('filter','lang:en');url.searchParams.append('filter',`symbol:${symbol.toUpperCase()}`);url.searchParams.set('client','screener');url.searchParams.set('streaming','false');url.searchParams.set('user_prostatus','non_pro');
  const data=await getJson(url);if(!Array.isArray(data?.items))throw new Error('Unexpected news list response.');
  return {symbol:symbol.toUpperCase(),source:'TradingView news mediator',auth:'anonymous',...filterNews(data.items,limit)};
}
function astText(node:unknown):string {if(typeof node==='string')return node;if(Array.isArray(node))return node.map(astText).join('');if(node&&typeof node==='object'){const n=node as {children?:unknown;type?:string};const text=astText(n.children);return n.type==='paragraph'||n.type==='p'||n.type==='*'?text+'\n\n':text;}return '';}
export function parseStory(j:any) {
  const restricted=j.paywall===true || (typeof j.permission==='string' && !['full','full_access'].includes(j.permission.toLowerCase()));
  const summary = typeof j.short_description === 'string' ? j.short_description.trim() : '';
  const text = astText(j.ast_description).trim();
  const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();
  const headline = typeof j.title === 'string' ? j.title : '';
  const normalizedText = normalize(text);
  const body = restricted || !text || [summary, headline].some(value => normalizedText === normalize(value)) ? null : text.slice(0, 30000);
  return {id:j.id??null,title:j.title??null,published:typeof j.published==='number'?new Date(j.published*1000).toISOString():null,provider:j.provider?.name??null,paywall:j.paywall??null,permission:j.permission??null,access:restricted?'restricted':body?'provided_body':'no_body',body,summary:typeof j.short_description==='string'?j.short_description.slice(0,3000):null,body_may_be_incomplete:true};
}
export async function getStory(id:string) {
  z.string().min(1).max(250).regex(/^[\w:.,-]+$/).parse(id);
  const url = new URL('https://news-mediator.tradingview.com/public/news/v1/story');
  url.search = new URLSearchParams({ id, lang: 'en', user_prostatus: 'non_pro' }).toString();
  const response = await getJson(url);
  if (!response || typeof response !== 'object' || response.id !== id) {
    throw new Error('Unexpected story response or mismatched article ID.');
  }
  const parsed = parseStory(response);
  if (parsed.body) return { ...parsed, auth: 'anonymous' };
  return { ...parsed, auth: 'anonymous', ...await readWebStory(response.story_path) };
}
