import CDP from 'chrome-remote-interface';
import { interpretPage, readStoryPage, validateStoryPath } from './story-page.js';
import { classifyTarget, type CdpTarget } from '../connection/cdp.js';

export { interpretPage, validateStoryPath } from './story-page.js';

type ShellTab={id:string;active:boolean};
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const tabsExpression=`[...document.querySelectorAll('.tab')].map(x=>({id:x.id,active:x.classList.contains('active')}))`;
export async function readDesktopStory(path:unknown,host:string,port:number) {
 const url=validateStoryPath(path),before=await CDP.List({host,port}) as unknown as CdpTarget[];
 const news=before.filter(t=>classifyTarget(t)==='news');
 const shells=before.filter(t=>t.type==='page'&&t.url.startsWith('file:')&&t.url.includes('/window/index.html'));
 if(news.length!==1||shells.length!==1)throw new Error('Desktop story requires one news page and one TradingView window to preserve tab state.');
 const shell=await CDP({host,port,target:shells[0]!.id});let source:any,article:any,ownTab:string|undefined,active:string|undefined;
 try {
  const initial=await shell.Runtime.evaluate({expression:tabsExpression,returnByValue:true});const tabs=initial.result.value as ShellTab[];if(!Array.isArray(tabs)||tabs.filter(x=>x.active).length!==1)throw new Error('Cannot safely identify active TradingView tab.');
  active=tabs.find(x=>x.active)!.id;
  source=await CDP({host,port,target:news[0]!.id});
  await source.Runtime.evaluate({expression:`window.open(${JSON.stringify(url)},'_blank')`,returnByValue:true});
  let targetId:string|undefined;
  for(let i=0;i<50;i++){
   const current=await shell.Runtime.evaluate({expression:tabsExpression,returnByValue:true});const now=current.result.value as ShellTab[];const added=now.filter(x=>!tabs.some(t=>t.id===x.id));
   if(added.length>1)throw new Error('Several tabs appeared; cannot safely identify the temporary tab.');
   const list=await CDP.List({host,port}) as unknown as CdpTarget[];
   const candidates=list.filter(t=>t.type==='page'&&!before.some(b=>b.id===t.id)&&t.url.split('?')[0]===url.split('?')[0]);
   if(candidates.length>1)throw new Error('Several article targets appeared; cannot safely identify the temporary page.');
   if(added.length===1&&candidates.length===1){ownTab=added[0]!.id;targetId=candidates[0]!.id;break;}await sleep(200);
  }
  if(!targetId||!ownTab)throw new Error('Temporary article page did not open or could not be identified.');
  article=await CDP({host,port,target:targetId});
  const expression = '(' + readStoryPage + ')(' + JSON.stringify({ path: new URL(url).pathname }) + ')';
  for(let i=0;i<60;i++){const r=await article.Runtime.evaluate({expression,returnByValue:true});if(r.exceptionDetails)throw new Error('Could not inspect article page.');if(r.result.value?.status==='visible'||r.result.value?.status==='restricted'||r.result.value?.status==='partial'||r.result.value?.status==='login'||r.result.value?.status==='verification')return interpretPage(r.result.value);await sleep(200);}
  return interpretPage({status:'unavailable'});
 }finally{
  if(article)await article.close();if(source)await source.close();
  if(ownTab){const cleanup=`(()=>{const t=document.getElementById(${JSON.stringify(ownTab)});if(!t||!t.classList.contains('tab'))return 'missing';const active=t.classList.contains('active');const b=t.querySelector('button.tab-close-button');if(!b)return 'missing_close';b.click();if(active){const original=document.getElementById(${JSON.stringify(active)});original?.querySelector('.tab-title')?.click()}return 'closed'})()`;const r=await shell.Runtime.evaluate({expression:cleanup,returnByValue:true});if(r.result.value!=='closed')throw new Error('Could not close temporary TradingView tab; inspect the desktop window.');}
  await shell.close();
 }
}
