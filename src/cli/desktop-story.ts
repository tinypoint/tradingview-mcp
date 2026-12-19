import CDP from 'chrome-remote-interface';
import { classifyTarget, type CdpTarget } from '../connection/cdp.js';

type ShellTab={id:string;active:boolean};
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const tabsExpression=`[...document.querySelectorAll('.tab')].map(x=>({id:x.id,active:x.classList.contains('active')}))`;
export function validateStoryPath(path:unknown):string {
 if(typeof path!=='string'||!path.startsWith('/news/')||path.startsWith('//'))throw new Error('News service did not provide a safe article page path.');
 const u=new URL(path,'https://www.tradingview.com');if(u.origin!=='https://www.tradingview.com'||!u.pathname.startsWith('/news/')||u.username||u.password)throw new Error('Unsafe article page path.');return u.href;
}
export function interpretPage(result:any) {
 if(!result || result.status==='unavailable')return {page_access:'unavailable',page_body:null,page_note:'Article page did not expose readable content.'};
 if(result.status==='restricted')return {page_access:'restricted',page_body:null,page_note:'Page displays a sign-in, subscription or access restriction.'};
 if(result.status==='partial')return {page_access:'partial',page_body:null,page_note:'Page indicates partial or restricted content; no body extracted.'};
 if(result.status!=='visible'||typeof result.body!=='string'||!result.body.trim())return {page_access:'unavailable',page_body:null,page_note:'No visible article paragraphs found.'};
 return {page_access:'visible_body',page_body:result.body.slice(0,30000),page_note:'Visible article page content; may be incomplete or truncated.'};
}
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
  const expression=`(()=>{if(document.readyState!=='complete')return {status:'loading'};const a=document.querySelector('article:not([data-qa-id="news-headline-card"])');if(!a)return {status:'unavailable'};const visible=e=>{for(let x=e;x;x=x.parentElement){let s=getComputedStyle(x);if(s.display==='none'||s.visibility!=='visible'||Number(s.opacity)<1||s.filter.includes('blur(')||s.clipPath!=='none'||x.hidden||x.getAttribute('aria-hidden')==='true'||x.hasAttribute('inert'))return false;if(x!==e&&/(hidden|clip)/.test(s.overflowY)){let a=e.getBoundingClientRect(),b=x.getBoundingClientRect();if(a.top<b.top||a.bottom>b.bottom)return false;}}return e.getClientRects().length>0};const body=a.querySelector('[class*="body-"]');if(!body)return {status:'unavailable'};const hints=[...a.querySelectorAll('p,button,a,div')].filter(e=>visible(e)&&e.children.length===0).map(e=>e.innerText?.trim()||'').filter(Boolean);const blocked=hints.some(s=>/^(subscribe|sign in|log in|unlock|upgrade|subscription required|subscriber.only|read the full article|continue reading)(\\b|\\s|$)/i.test(s));if(blocked)return {status:'restricted'};const all=[...body.querySelectorAll('p')];const paragraphs=all.filter(visible).map(e=>e.innerText.trim()).filter(Boolean);if(!paragraphs.length)return {status:'unavailable'};if(paragraphs.length!==all.length)return {status:'partial'};return {status:'visible',body:paragraphs.join('\\n\\n')}})()`;
  for(let i=0;i<60;i++){const r=await article.Runtime.evaluate({expression,returnByValue:true});if(r.exceptionDetails)throw new Error('Could not inspect article page.');if(r.result.value?.status==='visible'||r.result.value?.status==='restricted'||r.result.value?.status==='partial')return interpretPage(r.result.value);await sleep(200);}
  return interpretPage({status:'unavailable'});
 }finally{
  if(article)await article.close();if(source)await source.close();
  if(ownTab){const cleanup=`(()=>{const t=document.getElementById(${JSON.stringify(ownTab)});if(!t||!t.classList.contains('tab'))return 'missing';const active=t.classList.contains('active');const b=t.querySelector('button.tab-close-button');if(!b)return 'missing_close';b.click();if(active){const original=document.getElementById(${JSON.stringify(active)});original?.querySelector('.tab-title')?.click()}return 'closed'})()`;const r=await shell.Runtime.evaluate({expression:cleanup,returnByValue:true});if(r.result.value!=='closed')throw new Error('Could not close temporary TradingView tab; inspect the desktop window.');}
  await shell.close();
 }
}
