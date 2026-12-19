import { pageGate, readEgoPage } from './ego-page.js';

const origin = 'https://www.tradingview.com';

export function validateStoryPath(path: unknown): string {
  if (typeof path !== 'string' || !path.startsWith('/news/') || /[\\%?#\s\x00-\x1f\x7f]/.test(path)) {
    throw new Error('News service did not provide a safe article page path.');
  }
  const url = new URL(path, origin);
  if (url.origin !== origin || url.pathname !== path || !/^\/news\/[A-Za-z0-9_.,:-]+\/?$/.test(path)) {
    throw new Error('Unsafe article page path.');
  }
  return url.href;
}

type StoryPage = { status: string; body?: string; url?: string };

export function interpretPage(result?: StoryPage) {
  switch (result?.status) {
    case 'login':
    case 'verification':
    case 'restricted':
      return { page_access: 'restricted', page_body: null, page_note: result.status === 'restricted' ?
        'Page displays an access restriction or blocking dialog.' : 'Page requires sign-in or verification. Complete it in the browser before retrying.' };
    case 'partial':
      return { page_access: 'partial', page_body: null, page_note: 'Page indicates partial or restricted content; no body extracted.' };
    case 'visible':
      if (typeof result.body === 'string' && result.body.trim()) {
        return { page_access: 'visible_body', page_body: result.body.slice(0, 30000), page_note: 'Visible article page content; may be incomplete or truncated.' };
      }
      break;
  }
  return { page_access: 'unavailable', page_body: null, page_note: result?.status === 'unexpected_page' ?
    'The browser did not reach the requested TradingView article.' : 'Article page did not expose verifiable visible paragraphs.' };
}

export const readStoryPage = String.raw`({path}) => {
  ${pageGate}
  const gate = pageGate();
  if (gate) return {status: gate};
  const requested = path.replace(/\/$/, '');
  const current = location.pathname.replace(/\/$/, '');
  // TradingView redirects its short provider path to the same article with a slug.
  if (location.origin !== 'https://www.tradingview.com' ||
      !(current === requested || current.startsWith(requested + '-'))) return {status:'unexpected_page'};
  if (document.readyState !== 'complete') return {status:'loading'};
  const article = document.querySelector('article:not([data-qa-id="news-headline-card"]):has(h1)');
  if (!article) return {status:'loading'};

  const visible = e => {
    const rect = e.getBoundingClientRect();
    for (let node = e; node; node = node.parentElement) {
      const s = getComputedStyle(node);
      if (s.display === 'none' || s.visibility !== 'visible' || Number(s.opacity) < 1 ||
          s.filter.includes('blur(') || s.clipPath !== 'none' || s.maskImage !== 'none' || node.hidden ||
          node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('inert')) return false;
      if (node !== e && /hidden|clip/.test(s.overflowY)) {
        const parent = node.getBoundingClientRect();
        if (rect.top < parent.top - 1 || rect.bottom > parent.bottom + 1) return false;
      }
    }
    const style = getComputedStyle(e);
    return e.getClientRects().length > 0 && !(Number(style.webkitLineClamp) > 0 && e.scrollHeight > e.clientHeight + 1);
  };
  const body = article.querySelector('[class*="body-"]');
  const gateText = /^(?:subscribe|sign in|log in|unlock|upgrade|subscription required|subscriber.only|read the full article|continue reading)(?:\b|\s|$)|^(?:登录|登入|订阅|訂閱|解锁|解鎖|ログイン|購読)(?:后|後|以|即可|查看|全文|して|が必要|$)/i;
  const hasGate = [...article.querySelectorAll('p,button,a,div,[role=alert]'),
    ...document.querySelectorAll('[aria-modal=true], [role=alert], [class*="paywall"], [data-qa-id*="paywall"]')].some(e =>
    visible(e) && (e.children.length === 0 || e.matches('button,[role=alert],[class*="paywall"],[data-qa-id*="paywall"]')) && gateText.test(e.innerText?.trim() || ''));
  if (hasGate) return {status:'restricted'};
  if (!body) return {status:'loading'};
  const all = [...body.querySelectorAll('p')].filter(p => p.textContent?.trim());
  const paragraphs = all.filter(p => visible(p) && [...p.querySelectorAll('*')].every(node =>
    ![...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent.trim()) || visible(node)
  )).map(p => p.innerText.trim()).filter(Boolean);
  if (paragraphs.length !== all.length) return {status:'partial'};
  if (!paragraphs.length) return {status:'loading'};
  return {status:'visible', body:paragraphs.join('\n\n').slice(0,30000), url:location.origin + location.pathname};
}`;

export async function readWebStory(path: unknown) {
  let url: string;
  try { url = validateStoryPath(path); }
  catch (error) {
    return { ...interpretPage(), page_note: (error as Error).message, page_url: null, page_source: 'ego_lite' };
  }
  try {
    const snapshot = await readEgoPage<StoryPage>('article', url, readStoryPage, { path: new URL(url).pathname });
    return { ...interpretPage(snapshot), page_url: snapshot.url ?? url, page_source: 'ego_lite' };
  } catch (error) {
    return { ...interpretPage(), page_note: (error as Error).message, page_url: url, page_source: 'ego_lite' };
  }
}
