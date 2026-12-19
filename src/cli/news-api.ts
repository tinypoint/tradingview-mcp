import CDP from 'chrome-remote-interface';
import { z } from 'zod';
import { classifyTarget, type CdpTarget } from '../connection/cdp.js';

export const symbolSchema=z.string().trim().regex(/^[A-Za-z0-9_]+:[A-Za-z0-9.!_-]+$/).max(60);
export function parseInstant(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) throw new Error('Time must be an ISO 8601 timestamp with Z or an explicit offset.');
  return Date.parse(value);
}
export function filterNews(items: any[], query: string, limit: number, since?:number, until?:number) {
  const times=items.map(x=>Number(x.published)*1000).filter(Number.isFinite);
  const selected=items.filter(x=>typeof x.title==='string' && x.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()) && Number.isFinite(Number(x.published)) && (since===undefined || Number(x.published)*1000>=since) && (until===undefined || Number(x.published)*1000<until));
  return {scanned:items.length,scan_range:{from:times.length?new Date(Math.min(...times)).toISOString():null,to:times.length?new Date(Math.max(...times)).toISOString():null},complete:false,items:selected.slice(0,limit).map(x=>({id:x.id,title:x.title,published:new Date(Number(x.published)*1000).toISOString(),provider:x.provider?.name??null,paywall:x.paywall??null,url:x.storyPath ? new URL(x.storyPath,'https://www.tradingview.com').href : null}))};
}
export async function getJson(url: URL, desktop:boolean, host:string, port:number):Promise<any> {
  if (!desktop) { const response=await fetch(url,{signal:AbortSignal.timeout(15000)});if(!response.ok)throw new Error(`News service returned HTTP ${response.status}.`);return response.json(); }
  const targets=await CDP.List({host,port}) as unknown as CdpTarget[];const news=targets.filter(t=>classifyTarget(t)==='news');
  if(news.length!==1)throw new Error('Desktop mode requires exactly one open TradingView news-flow tab.');
  const c=await CDP({host,port,target:news[0]!.id});
  try {const expr=`(async()=>{const r=await fetch(${JSON.stringify(url.href)},{credentials:'include'});if(!r.ok)return {error:'News service returned HTTP '+r.status};return {data:await r.json()}})()`;const out=await c.Runtime.evaluate({expression:expr,awaitPromise:true,returnByValue:true});if(out.exceptionDetails||!out.result.value)throw new Error('Desktop news request failed.');const result=out.result.value as {error?:string;data?:unknown};if(result.error)throw new Error(result.error);return result.data;}finally{await c.close()}
}
export async function listNews(symbol:string, query:string, limit:number, since:string|undefined, until:string|undefined, desktop:boolean, host:string, port:number) {
  symbolSchema.parse(symbol);z.string().max(100).parse(query);z.number().int().min(1).max(50).parse(limit);
  const start=parseInstant(since),end=parseInstant(until);if(start!==undefined&&end!==undefined&&start>=end)throw new Error('Since must precede until.');
  const url=new URL('https://news-mediator.tradingview.com/news-flow/v2/news');url.searchParams.append('filter','lang:en');url.searchParams.append('filter',`symbol:${symbol.toUpperCase()}`);url.searchParams.set('client','screener');url.searchParams.set('streaming','false');url.searchParams.set('user_prostatus','non_pro');
  const data=await getJson(url,desktop,host,port);if(!Array.isArray(data?.items))throw new Error('Unexpected news list response.');
  return {symbol:symbol.toUpperCase(),keyword:query,source:'TradingView news mediator',auth:desktop?'desktop':'anonymous',time_filter:{since_inclusive:since??null,until_exclusive:until??null},...filterNews(data.items,query,limit,start,end)};
}
function astText(node:unknown):string {if(typeof node==='string')return node;if(Array.isArray(node))return node.map(astText).join('');if(node&&typeof node==='object'){const n=node as {children?:unknown;type?:string};const text=astText(n.children);return n.type==='paragraph'||n.type==='p'||n.type==='*'?text+'\n\n':text;}return '';}
export function parseStory(j:any) {
  const restricted=j.paywall===true || (typeof j.permission==='string' && !['full','full_access'].includes(j.permission.toLowerCase()));
  const text=astText(j.ast_description).trim().slice(0,30000);
  return {id:j.id??null,title:j.title??null,published:typeof j.published==='number'?new Date(j.published*1000).toISOString():null,provider:j.provider?.name??null,paywall:j.paywall??null,permission:j.permission??null,access:restricted?'restricted':text?'provided_body':'no_body',body:restricted?null:(text||null),summary:typeof j.short_description==='string'?j.short_description.slice(0,3000):null,body_may_be_incomplete:true};
}
export async function getStory(id:string,desktop:boolean,host:string,port:number) {
  z.string().min(1).max(250).regex(/^[\w:.,-]+$/).parse(id);const u=new URL('https://news-mediator.tradingview.com/public/news/v1/story');for(const [k,v] of Object.entries({id,lang:'en',user_prostatus:'non_pro'}))u.searchParams.set(k,v);const j=await getJson(u,desktop,host,port);if(!j||typeof j!=='object'||!j.id)throw new Error('Unexpected story response.');return {...parseStory(j),auth:desktop?'desktop':'anonymous'};
}
