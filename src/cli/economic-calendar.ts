import CDP from 'chrome-remote-interface';

export function instant(value:string|undefined):number|undefined {
 if(value===undefined)return undefined;
 if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)||!Number.isFinite(Date.parse(value)))throw new Error('Calendar times must be ISO 8601 timestamps with Z or an explicit offset.');
 return Date.parse(value);
}
export function selectEconomic(raw:any, since?:string, until?:string) {
 const start=instant(since),end=instant(until);
 if(start!==undefined&&end!==undefined&&start>=end)throw new Error('Calendar --since must precede --until.');
 if(!raw||!Array.isArray(raw.events)||raw.events.length===0)throw new Error('No readable economic event rows in the desktop page: it may be empty, loading, require login, or deny access. Check the calendar tab.');
 const valid=raw.events.filter((x:any)=>typeof x.time==='string'&&Number.isFinite(Date.parse(x.time))&&typeof x.title==='string'&&x.title.length>0);
 if(valid.length!==raw.events.length)throw new Error('Calendar page rows are incomplete or changed; cannot safely interpret them.');
 const sorted=valid.map((e:any)=>Date.parse(e.time)).sort((a:number,b:number)=>a-b);
 return {type:'economic',source:'TradingView Desktop economic calendar page',source_url:raw.url,access:'existing desktop page context; account or permission not independently verified',retrieved_at:new Date().toISOString(),timezone:'UTC',page_timezone:raw.pageTimezone??null,page_filters:{countries:raw.countries??null,other:'Existing category, importance and week filters apply; inspect the page.'},page_period:raw.pagePeriod??null,loaded_count:valid.length,loaded_range:{from:new Date(sorted[0]).toISOString(),to:new Date(sorted[sorted.length-1]).toISOString()},time_filter:{since_inclusive:since??null,until_exclusive:until??null},complete:false,limitations:'Only currently loaded page rows are read; filters and page virtualization may exclude events. A zero match does not prove no events exist.',events:valid.filter((e:any)=>(start===undefined||Date.parse(e.time)>=start)&&(end===undefined||Date.parse(e.time)<end))};
}
export async function economicCalendar(host:string,port:number,since?:string,until?:string) {
 instant(since);instant(until);
 const targets=await CDP.List({host,port});
 const pages=targets.filter(t=>{try {const u=new URL(t.url);return t.type==='page' && u.hostname==='www.tradingview.com' && u.pathname==='/economic-calendar/';}catch{return false;}});
 if(pages.length!==1)throw new Error(`Expected exactly one open TradingView economic calendar tab; found ${pages.length}. Open that type in the calendar tab.`);
 const c=await CDP({host,port,target:pages[0]!.id});
 try {
  const expression=`(()=>{const rows=[...document.querySelectorAll('[data-name="economic-calendar-item"]')];const events=rows.map(e=>{const values=[...e.querySelectorAll('[class*="values-"] > [class*="value-"]')].map(x=>x.innerText.trim().replace(/\\s+/g,' '));return {time:e.querySelector('time')?.getAttribute('datetime')??null,title:e.querySelector('[class*="titleText-"]')?.innerText?.trim()??null,country:e.getAttribute('data-country'),category:e.getAttribute('data-category'),importance:e.querySelector('[class*="importanceIcon-"]')?.getAttribute('title')??null,actual:values[0]??null,forecast:values[1]??null,prior:values[2]??null}});const body=document.body.innerText;return {url:location.href.split('?')[0],countries:new URL(location.href).searchParams.get('countries'),pageTimezone:body.match(/UTC[+-]\\d{1,2}(?::\\d{2})?/)?.[0]??null,pagePeriod:body.match(/[A-Z][a-z]{2} \\d{1,2} — [A-Z][a-z]{2} \\d{1,2}, \\d{4}/)?.[0]??null,events}})()`;
  const r=await c.Runtime.evaluate({expression,returnByValue:true}); if(r.exceptionDetails || !r.result.value)throw new Error('Failed to read economic calendar page.');
  return selectEconomic(r.result.value,since,until);
 }finally{await c.close();}
}
export function formatEconomic(d:any):string {
 return `Economic calendar · TradingView Desktop · UTC · loaded ${d.loaded_count} · range ${d.loaded_range.from} to ${d.loaded_range.to} · complete: false\nPage week: ${d.page_period??'unknown'}; page timezone: ${d.page_timezone??'unknown'}; existing page filters apply.\nFilter: since inclusive ${d.time_filter.since_inclusive??'none'}, until exclusive ${d.time_filter.until_exclusive??'none'}\n${d.events.length?d.events.map((e:any)=>`${e.time} · ${e.country??'?'} · ${e.title} · ${e.importance??'?'} · actual ${e.actual??'unavailable'} · forecast ${e.forecast??'unavailable'} · prior ${e.prior??'unavailable'}`).join('\n'):'No matches among loaded rows.'}\n${d.limitations}\n`;
}
