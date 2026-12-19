import { afterEach, describe, expect, test, vi } from 'vitest';
import { fundamentals, calendar, formatData } from '../src/cli/fundamentals.js';
import { runCommand } from '../src/cli/commands.js';
afterEach(()=>vi.unstubAllGlobals());
describe('fundamentals and calendar',()=>{
 test('preserves missing ETF values and reports currency and fiscal period',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({data:[{s:'AMEX:SPY',d:['USD',null,null,null,null,null,null,null,null,null,null,null]}]})}));
  const x=await fundamentals('AMEX:SPY'); expect(x.currency).toBe('USD'); expect(x.values.net_income_fq).toBeNull(); expect(x.missing_fields).toContain('net_income_fq'); expect(formatData('fundamentals',x)).toContain('unavailable');
 });
 test('returns explicit limited coverage and no invented event',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({data:[{s:'AMEX:SPY',d:['USD',null,null,null,null,null,null,null,null,null,null,null]}]})}));
  const x=await calendar('AMEX:SPY'); expect(x.events).toEqual([]); expect(x.complete).toBe(false); expect(x.macro.available).toBe(false);
 });
 test('reports scanner access errors',async()=>{vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:false,status:403}));await expect(fundamentals('NYSE:CLF')).rejects.toThrow('HTTP 403');});
 test('rejects legacy news parameters explicitly',async()=>{await expect(runCommand(['news-filter','NYSE:CLF','steel','10'])).rejects.toThrow('removed');await expect(runCommand(['news-filter','NYSE:CLF','--since','2026-01-01T00:00:00Z'])).rejects.toThrow('no longer supports');});
});
