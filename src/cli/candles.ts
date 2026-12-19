import { z } from 'zod';
import { CdpClient } from '../connection/cdp.js';
import { TradingViewPage } from '../connection/tradingview.js';
import { TimeframeSchema } from '../types.js';
const schema = z.object({symbol:z.string().trim().regex(/^[A-Za-z0-9_]+:[A-Za-z0-9.!_-]+$/).max(60),timeframe:TimeframeSchema,count:z.number().int().min(1).max(5000).default(100)});
export async function candles(client:CdpClient, args:unknown) {
  const {symbol,timeframe,count}=schema.parse(args);
  const page=new TradingViewPage(client);
  await page.setSymbol(symbol.toUpperCase());
  await page.setTimeframe(timeframe);
  const expected=JSON.stringify(symbol.toUpperCase());
  const expression=`(async()=>{
    const w=window._exposed_chartWidgetCollection?.activeWidget?.()?.value?.();
    if (!w?.model) return {error:'Cannot verify data readiness on this TradingView version.'};
    for(let i=0;i<80;i++){
      const s=w.model().mainSeries(), actual=s.proSymbol?.(), displayed=w.getSymbol(), resolution=w.getResolution();
      const desired=${JSON.stringify(timeframe)}, mapping={'1m':'1','3m':'3','5m':'5','15m':'15','30m':'30','1h':'60','2h':'120','4h':'240','1d':'D','1w':'W','1M':'M'};
      if(!s.isLoading() && !s.isFailed() && s.isCompleted() && s.bars().size()>0 && resolution===mapping[desired] && actual?.split(':').at(-1)===${expected}.split(':').at(-1) && displayed?.split(':').at(-1)===${expected}.split(':').at(-1) && (actual===${expected} || displayed===${expected})) return {actual,displayed,resolution};
      await new Promise(r=>setTimeout(r,250));
    }
    return {error:'Timed out waiting for the exact requested exchange, symbol, timeframe and loaded bars.'};
  })()`;
  const ready=await client.evaluate<{error?:string;actual?:string;displayed?:string}>(expression);
  if(ready.error) throw new Error(ready.error);
  const bars=await page.getOhlcv(count);
  return {requested:{symbol,timeframe,count},actual:{symbol:ready.actual,displayedSymbol:ready.displayed,timeframe},count:bars.length,range:{from:bars[0]?.time ?? null,to:bars.at(-1)?.time ?? null},bars};
}
