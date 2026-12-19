import { symbolSchema } from './news-api.js';

const fields = ['currency','market_cap_basic','price_earnings_ttm','earnings_per_share_diluted_ttm','total_revenue_fq','net_income_fq','earnings_per_share_fq','earnings_per_share_forecast_fq','fiscal_period_end_fq','earnings_release_date','earnings_release_next_date','dividends_yield_current'] as const;
const dateFields = new Set(['fiscal_period_end_fq','earnings_release_date','earnings_release_next_date']);
export async function fundamentals(symbol: string) {
  symbolSchema.parse(symbol); symbol = symbol.toUpperCase();
  if (!/^(NYSE|NASDAQ|AMEX|NYSEARCA|BATS):/.test(symbol)) throw new Error('Only US exchange-qualified symbols NYSE, NASDAQ, AMEX, NYSEARCA or BATS are supported by this scanner.');
  const response=await fetch('https://scanner.tradingview.com/america/scan', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbols:{tickers:[symbol],query:{types:[]}},columns:fields}),signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw new Error(`TradingView scanner returned HTTP ${response.status}; access or service unavailable.`);
  const j=await response.json() as any;
  const row=j?.data?.find((x:any)=>x.s===symbol);
  if (!row || !Array.isArray(row.d) || row.d.length!==fields.length) throw new Error(`No matching scanner data for ${symbol}; verify the exchange and symbol.`);
  const values:Record<string,unknown>={};
  fields.forEach((f,i)=>{const value=row.d[i]??null;values[f]=dateFields.has(f) && typeof value==='number' ? new Date(value*1000).toISOString() : value;});
  return {symbol,source:'TradingView America stock scanner',source_url:'https://scanner.tradingview.com/america/scan',access:'anonymous',retrieved_at:new Date().toISOString(),currency:values.currency,currency_note:'Scanner currency field; financial reporting currency has not been independently verified.',periods:{fq:'latest fiscal quarter reported by scanner',ttm:'trailing twelve months',current:'current as supplied by scanner',fiscal_period_end_fq:values.fiscal_period_end_fq},values,missing_fields:fields.filter(f=>values[f]===null),limitations:'Scanner fields can be unavailable, delayed or revised; null does not establish why data is missing. Period end may be absent. Not a full financial statement.'};
}
export async function calendar(symbol:string) {
 const data=await fundamentals(symbol); const next=data.values.earnings_release_next_date;
 return {symbol:data.symbol,source:data.source,access:data.access,retrieved_at:data.retrieved_at,timezone:'UTC',events:typeof next==='string' && Date.parse(next)>=Date.now()?[{type:'next_earnings_release',time:next,source_field:'earnings_release_next_date',time_precision:'as supplied by scanner; subject to change'}]:[],company_coverage:'Only the next earnings release field is checked; dividends, splits and other events are not covered.',macro:{available:false,reason:'Macro events are not included in this earnings command; use calendar economic with the Desktop economic page.'},complete:false};
}
export function formatData(command:string, value:unknown):string {
 const d=value as any;
 if(command==='calendar') return `Calendar ${d.symbol} · ${d.source} · UTC · complete: false\n${d.events.length?d.events.map((e:any)=>`${e.time} · ${e.type}`).join('\n'):'No future earnings date supplied.'}\n${d.company_coverage}\nMacro unavailable: ${d.macro.reason}\n`;
 return `Fundamentals ${d.symbol} · ${d.source} · anonymous · retrieved ${d.retrieved_at}\nScanner currency: ${d.currency??'unknown'} (financial reporting currency unverified) · fiscal quarter end: ${d.periods.fiscal_period_end_fq??'unknown'}\n${Object.entries(d.values).map(([k,v])=>`${k}: ${v??'unavailable'}`).join('\n')}\nMissing: ${d.missing_fields.join(', ')||'none'}\n${d.limitations}\n`;
}
