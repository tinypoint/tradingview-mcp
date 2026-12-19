import {describe,expect,test,vi} from 'vitest';
const mocks=vi.hoisted(()=>({list:vi.fn(),connect:vi.fn()}));
vi.mock('chrome-remote-interface',()=>({default:Object.assign(mocks.connect,{List:mocks.list})}));
import {readDesktopStory} from '../src/cli/desktop-story.js';

describe('temporary article cleanup',()=>{
 test('closes the identified temporary tab and restores the original after read failure',async()=>{
  const shellId='shell',newsId='news',articleId='article';
  const before=[{type:'page',id:newsId,url:'https://www.tradingview.com/news-flow/'},{type:'page',id:shellId,url:'file:///app/window/index.html'}];
  const after=[...before,{type:'page',id:articleId,url:'https://www.tradingview.com/news/example:0/'}];
  mocks.list.mockReset().mockResolvedValueOnce(before).mockResolvedValue(after);
  const cleanup=vi.fn();let shellCount=0;
  const shell={Runtime:{evaluate:vi.fn(async ({expression}:{expression:string})=>{if(expression.includes('querySelectorAll'))return {result:{value:shellCount++===0?[{id:'old',active:true}]:[{id:'old',active:false},{id:'temp',active:true}]}};cleanup(expression);return {result:{value:'closed'}};})},close:vi.fn()};
  const news={Runtime:{evaluate:vi.fn(async()=>({result:{value:null}}))},close:vi.fn()};
  const article={Runtime:{evaluate:vi.fn(async()=>({exceptionDetails:{text:'failure'},result:{}}))},close:vi.fn()};
  mocks.connect.mockReset().mockImplementation(async ({target}:{target:string})=>target===shellId?shell:target===newsId?news:article);
  await expect(readDesktopStory('/news/example:0/','localhost',9222)).rejects.toThrow('Could not inspect');
  expect(cleanup).toHaveBeenCalledOnce();expect(cleanup.mock.calls[0]![0]).toContain('temp');expect(cleanup.mock.calls[0]![0]).toContain('old');expect(article.close).toHaveBeenCalledOnce();expect(shell.close).toHaveBeenCalledOnce();
 });
});
