import {describe,expect,test} from 'vitest';
import {interpretPage,validateStoryPath} from '../src/cli/desktop-story.js';
describe('desktop article permission handling',()=>{
 test('keeps page access separate and declines restricted/partial content',()=>{expect(interpretPage({status:'restricted',body:'secret'})).toMatchObject({page_access:'restricted',page_body:null});expect(interpretPage({status:'partial',body:'partial'})).toMatchObject({page_access:'partial',page_body:null});expect(interpretPage({status:'visible',body:'Visible text'})).toMatchObject({page_access:'visible_body',page_body:'Visible text'});});
 test('rejects external and invalid article URLs',()=>{expect(()=>validateStoryPath('//evil.example/news/x')).toThrow();expect(()=>validateStoryPath('/chart/x')).toThrow();expect(validateStoryPath('/news/example:0/')).toBe('https://www.tradingview.com/news/example:0/');});
});
