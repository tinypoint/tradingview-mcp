import {describe,expect,test} from 'vitest';
import {instant,selectEconomic,formatEconomic} from '../src/cli/economic-calendar.js';
import {runCommand} from '../src/cli/commands.js';
const raw={url:'https://www.tradingview.com/economic-calendar/',countries:'us',events:[{time:'2026-12-18T13:00:00.000Z',title:'CPI',actual:'2%',forecast:'3%',prior:'4%'},{time:'2026-12-19T13:00:00.000Z',title:'GDP',actual:'—',forecast:'1%',prior:'2%'}]};
describe('desktop economic calendar',()=>{
 test('filters loaded rows with explicit timezone and reports partial coverage',()=>{const x=selectEconomic(raw,'2026-12-18T00:00:00Z','2026-12-19T00:00:00Z');expect(x.loaded_count).toBe(2);expect(x.events.map((e:any)=>e.title)).toEqual(['CPI']);expect(x.complete).toBe(false);expect(x.page_filters.countries).toBe('us');expect(formatEconomic(x)).toContain('forecast 3%');});
 test('rejects unknown empty and broken pages',()=>{expect(()=>selectEconomic({events:[]})).toThrow('loading');expect(()=>selectEconomic({events:[{title:'missing time'}]})).toThrow('incomplete');});
 test('requires ordered explicit timezones',()=>{expect(()=>instant('2026-12-18')).toThrow('explicit offset');expect(()=>selectEconomic(raw,'2026-12-19T00:00:00Z','2026-12-18T00:00:00Z')).toThrow('precede');});
 test('unsupported calendar types fail explicitly',async()=>{await expect(runCommand(['calendar','dividends'])).rejects.toThrow('not yet been implemented');});
});
