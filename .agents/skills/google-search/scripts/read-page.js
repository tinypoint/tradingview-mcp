/* Executed by ego-browser nodejs. config is supplied by google-search. */
const { isIP } = await import('node:net');
const { lookup } = await import('node:dns/promises');

function publicIP(address) {
  if (isIP(address) === 4) {
    const [a, b, c] = address.split('.').map(Number);
    return a > 0 && a < 224 && a !== 10 && a !== 127 &&
      !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) &&
      !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && (
        b === 168 || b === 0 && (c === 0 || c === 2) || b === 88 && c === 99)) &&
      !(a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)) &&
      !(a === 203 && b === 0 && c === 113);
  }
  if (isIP(address) !== 6) return false;
  const normalized = new URL('http://[' + address + ']').hostname.slice(1, -1);
  // Global unicast only. Reject documentation, transition and special-use ranges.
  return /^[23][0-9a-f]{3}:/i.test(normalized) &&
    !/^(?:2001:(?:[0-9a-f]{0,2}:|db8:)|2002:|3fff:)/i.test(normalized);
}

function publicURL(input) {
  if (!/^https?:\/\/[^/?#]/i.test(input) || /[\s\\\u0000-\u001f\u007f]/u.test(input)) {
    throw new Error('Use an absolute HTTP(S) URL.');
  }
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
      /^https?:\/\/[^/?#]*@/i.test(input)) throw new Error('Use an HTTP(S) URL without credentials or a nonstandard port.');
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const ip = isIP(host);
  if (ip ? !publicIP(host) : !host.includes('.') ||
      /(?:^|\.)(?:localhost|local|localdomain|internal|lan|home|test|invalid|onion|example|alt)$/i.test(host) ||
      /(?:^|\.)home\.arpa$/i.test(host)) throw new Error('The address is not public.');
  return { url, host, ip };
}

async function publicDNS(host) {
  let timer;
  try {
    const local = await Promise.race([
      lookup(host, { all: true }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('DNS lookup timed out.')), 1800); }),
    ]);
    if (local.length && local.every(item => publicIP(item.address))) return true;
    // Some local proxies use the benchmark block for DNS aliases. Only accept a
    // hostname there if DNS independently confirms public A/AAAA records.
    if (!local.length || !local.every(item => /^198\.(?:18|19)\./.test(item.address))) return false;
    const records = await Promise.all(['A', 'AAAA'].map(async type => {
      const endpoint = new URL('https://dns.google/resolve');
      endpoint.searchParams.set('name', host);
      endpoint.searchParams.set('type', type);
      const response = await fetch(endpoint, { redirect: 'error', signal: AbortSignal.timeout(2000) });
      if (!response.ok) throw new Error('Public DNS lookup failed.');
      const data = await response.json();
      if (data.Status !== 0) throw new Error('Public DNS did not confirm the hostname.');
      return (data.Answer || []).filter(record => record.type === 1 || record.type === 28).map(record => record.data);
    }));
    const addresses = records.flat();
    return addresses.length > 0 && addresses.every(publicIP);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function pageText({ maxChars, responseUrl }) {
  const documentUrl = new URL(location.href);
  const expected = new URL(responseUrl);
  documentUrl.hash = expected.hash = '';
  if (documentUrl.href !== expected.href) return { reason: 'load_failed' };
  const title = document.title.trim();
  const result = { title, text: null, truncated: false, extraction: null };
  const visible = node => {
    if (!node.getClientRects().length || node.closest('[hidden],[inert],[aria-hidden="true"],details:not([open])') ||
        !node.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    const rect = node.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    for (let parent = node; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (/blur\(|opacity\(/.test(style.filter) || style.clipPath !== 'none' || style.maskImage !== 'none' || style.clip !== 'auto' ||
          (Number(style.webkitLineClamp) > 0 && parent.scrollHeight > parent.clientHeight + 1)) return false;
      if (parent !== node && /^(hidden|clip)$/.test(style.overflowY)) {
        const bounds = parent.getBoundingClientRect();
        if (rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1) return false;
      }
    }
    return true;
  };
  const overlays = [...document.querySelectorAll('[role=dialog],[aria-modal=true],dialog[open],[role=alert]')]
    .filter(visible).map(node => node.innerText.trim().slice(0, 4000));
  const lead = [...document.querySelectorAll('title,h1,h2')].filter(node => node.tagName === 'TITLE' || visible(node))
    .slice(0, 8).map(node => node.textContent.trim());
  const gate = [...lead, ...overlays].join('\n');
  const challenge = document.querySelector('#challenge-form,#captcha-form,#cf-challenge-running,.g-recaptcha,iframe[src*="/recaptcha/"]');
  if (/^(?:Just a moment|Attention required|Verify (?:that )?you are human|Security check|CAPTCHA|人机验证|安全验证)/im.test(gate) ||
      (challenge && visible(challenge))) return { ...result, reason: 'verification_required' };
  if (/^\/(?:.*\/)?(?:login|log-?in|sign-?in)(?:\/|$)/i.test(location.pathname) ||
      /^(?:sign in|log in|login|登录|登入)(?:\s+to\b|\s+in\b|\s*[·|—:-]|\s+required|后|後|$)/im.test(gate)) {
    return { ...result, reason: 'login_required' };
  }
  const paywall = /^(?:subscribe to (?:continue|read|unlock)|this (?:article|content) is (?:for subscribers|only available)|already a subscriber|subscription required|subscriber.only|unlock (?:this|the full) article|订阅后|訂閱後|订阅以|訂閱以|仅限订阅|僅限訂閱)/i;
  const notices = [...document.querySelectorAll('article p, main p, [class*="paywall"], [id*="paywall"], [data-testid*="paywall"]')];
  const declaredPaywall = document.querySelector('meta[itemprop="isAccessibleForFree"][content="false" i]') ||
    [...document.querySelectorAll('script[type="application/ld+json"]')].some(node =>
      /"isAccessibleForFree"\s*:\s*(?:false\b|"false")/i.test(node.textContent));
  if (declaredPaywall || [...overlays, ...lead].some(text => paywall.test(text)) || notices.some(node =>
    (paywall.test(node.innerText?.trim() || '') || node.matches('[class*="paywall-overlay"], [class*="paywall-gate"]')) && visible(node))) {
    return { ...result, reason: 'paywall' };
  }
  if ([...document.querySelectorAll('[aria-modal=true],dialog[open]')].some(visible)) {
    return { ...result, reason: 'page_blocked' };
  }

  const excluded = 'nav,aside,footer,form,dialog,noscript,[role=navigation],[role=complementary],[role=banner],[role=contentinfo],' +
    '[class*="sidebar"],[class*="related-"],[class*="recommend"],[class*="newsletter"],[class*="breadcrumb"],' +
    '[id*="sidebar"],[id*="related-"],[aria-label="Table of contents"],.toc,.headerlink,.ad,.advertisement,details:not([open])';
  const nodes = 'h1,h2,h3,h4,h5,h6,p,li,dt,dd,pre,figcaption,blockquote,td,th';
  const generic = 'div,section';
  const roots = [
    ['article', 'article,[itemprop="articleBody"]'], ['main', 'main,[role=main]'],
    ['content', '#content,#main-content,.document .body,#main,.content'], ['body', 'body'],
  ];
  const clean = value => value.replace(/[^\S\n]+/gu, ' ').trim();
  const line = node => {
    if (node.closest(excluded) || !visible(node)) return '';
    const container = 'li,dd,td,th';
    const heading = /^H[1-6]$/.test(node.tagName);
    if (node.parentElement?.closest(container) && !heading && !node.matches(container)) return '';
    let rendered = node.innerText;
    const nested = node.matches(container) ? 'ul,ol,table,' + excluded : nodes + ',' + excluded;
    for (const child of node.querySelectorAll('*')) {
      if (!child.matches(nested) && visible(child)) continue;
      const childText = child.innerText?.trim();
      if (childText) rendered = rendered.replace(childText, '');
    }
    const content = node.tagName === 'PRE' ? rendered.trimEnd() : clean(rendered).replace(/\n+/g, ' ');
    if (!content) return '';
    if (heading) return '#'.repeat(Number(node.tagName[1])) + ' ' + content.replace(/¶$/, '').trimEnd();
    if (node.tagName === 'LI') return '- ' + content;
    return content;
  };
  for (const [extraction, selector] of roots) {
    const candidates = [...document.querySelectorAll(selector)].filter(node => !node.closest(excluded) && visible(node)).slice(0, 20);
    let best = null;
    for (const root of candidates) {
      const blocks = [...root.querySelectorAll(nodes + ',' + generic)].filter(node => {
        if (node.parentElement?.closest('pre')) return false;
        if (!node.matches(generic)) return true;
        return !node.querySelector(nodes + ',' + generic) && !node.closest(nodes) &&
          [...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent.trim());
      });
      if (root.matches(generic) && !root.querySelector(nodes + ',' + generic)) blocks.push(root);
      const lines = [];
      let substantive = 0, length = 0, truncated = false;
      for (const node of blocks) {
        const value = line(node);
        if (!value) continue;
        if (!/^H[1-6]$/.test(node.tagName)) substantive += value.length;
        if (length + value.length + 2 > maxChars) {
          let part = value.slice(0, Math.max(0, maxChars - length - 2)).trimEnd();
          if (/[\uD800-\uDBFF]$/.test(part)) part = part.slice(0, -1);
          if (part) lines.push(part);
          truncated = true;
          break;
        }
        lines.push(value);
        length += value.length + 2;
      }
      if (substantive && (!best || substantive > best.substantive)) best = { lines, substantive, truncated };
    }
    if (best) return { ...result, reason: 'readable', text: best.lines.join('\n\n'), truncated: best.truncated, extraction };
  }
  return { ...result, reason: 'no_visible_text' };
}

async function readDocument(page, initial, result) {
  const allowed = new Map();
  const check = ({ host, ip }) => {
    if (ip) return Promise.resolve(true);
    if (!allowed.has(host)) allowed.set(host, publicDNS(host));
    return allowed.get(host);
  };
  if (!await check(initial)) return 'blocked_url';
  const frame = (await page.cdp('Page.getFrameTree', {}, { timeout: 1500 })).frameTree.frame.id;
  const cdp = (name, params = {}) => page.cdp(name, params, { timeout: 1800 });
  await cdp('Page.enable');
  await cdp('Network.enable');
  await cdp('Network.setBypassServiceWorker', { bypass: true });
  await cdp('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp('Fetch.enable', { patterns: [
    { urlPattern: '*', requestStage: 'Request' },
    { urlPattern: '*', resourceType: 'Document', requestStage: 'Response' },
  ] });
  await page.events();

  // Schedule navigation from the blank tab. Waiting on goto here would hold
  // Ego's Page channel while the request is paused, preventing its approval.
  await cdp('Runtime.evaluate', {
    expression: 'setTimeout(() => location.replace(' + JSON.stringify(initial.url.href) + '), 40); undefined',
  });
  const deadline = Date.now() + 14000;
  let documentOrigin = null;
  let documents = 0;
  let finalResponse = null;
  while (Date.now() < deadline) {
    const events = await page.events();
    for (const { method, params } of events) {
      if (method !== 'Fetch.requestPaused') continue;
      const { requestId, request, resourceType, responseStatusCode, responseHeaders = [], responseErrorReason } = params;
      const reject = () => cdp('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
      const main = resourceType === 'Document' && params.frameId === frame;
      if (responseErrorReason && main) { await reject(); return 'load_failed'; }
      if (responseStatusCode && main) {
        const header = name => responseHeaders.find(h => h.name.toLowerCase() === name)?.value || '';
        const code = responseStatusCode;
        if (code >= 300 && code < 400 && header('location')) {
          let redirect;
          try { redirect = publicURL(new URL(header('location'), request.url).href); } catch { /* Invalid destination. */ }
          if (!redirect || !await check(redirect)) { await reject(); return 'blocked_redirect'; }
          await cdp('Fetch.continueResponse', { requestId });
          continue;
        }
        result.final_url = request.url;
        result.http_status = code;
        result.content_type = header('content-type').split(';')[0].trim().toLowerCase() || null;
        let terminal = null;
        if (header('cf-mitigated') === 'challenge') terminal = 'verification_required';
        else if (code === 401) terminal = 'login_required';
        else if (code === 402) terminal = 'paywall';
        else if (code === 204 || code === 205) terminal = 'no_visible_text';
        else if (code >= 400 && ![403, 429, 503].includes(code)) terminal = 'http_error';
        else if (!['text/html', 'application/xhtml+xml'].includes(result.content_type) || /^attachment\b/i.test(header('content-disposition'))) {
          terminal = code >= 400 ? 'http_error' : 'non_html';
        }
        if (terminal) { await reject(); return terminal; }
        finalResponse = request.url;
        const csp = "default-src 'none'; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-src 'none'";
        await cdp('Fetch.continueResponse', {
          requestId, responseCode: code,
          responseHeaders: [
            ...responseHeaders.filter(({ name }) => !/^(?:refresh|link)$/i.test(name)),
            { name: 'Content-Security-Policy', value: csp },
          ],
        });
        continue;
      }
      if (request.method !== 'GET' || (!main && resourceType !== 'Stylesheet')) { await reject(); continue; }
      let target;
      try { target = publicURL(request.url); }
      catch {
        await reject();
        if (main) return 'blocked_redirect';
        continue;
      }
      if (!main && target.url.origin !== documentOrigin) { await reject(); continue; }
      if (main) {
        if (finalResponse) { await reject(); return 'blocked_redirect'; }
        if (++documents > 8) { await reject(); return 'redirect_limit'; }
        if (!await check(target)) { await reject(); return 'blocked_redirect'; }
        documentOrigin = target.url.origin;
        if (documents === 1) await cdp('Emulation.setScriptExecutionDisabled', { value: true });
      }
      await cdp('Fetch.continueRequest', { requestId });
    }
    if (finalResponse && events.some(event => event.method === 'Page.loadEventFired')) {
      const snapshot = await page.evaluate(pageText, { maxChars: config.maxChars, responseUrl: finalResponse });
      Object.assign(result, snapshot);
      if (result.http_status >= 400 && ['readable', 'no_visible_text'].includes(snapshot.reason)) {
        result.text = null;
        result.truncated = false;
        result.extraction = null;
        return 'http_error';
      }
      return snapshot.reason;
    }
    await new Promise(resolve => setTimeout(resolve, 35));
  }
  return 'load_timeout';
}

async function main() {
  const result = { reason: 'browser_error' };
  let initial;
  try {
    initial = publicURL(config.url);
  } catch (error) {
    result.reason = 'blocked_url';
    result.detail = error instanceof TypeError ? 'Invalid URL syntax.' : error.message;
  }
  try {
    if (!initial) return;
    const task = await createTaskSpace(config.space);
    result.space_created = true;
    const page = task.page('p1');
    result.reason = await readDocument(page, initial, result);
  } catch (error) {
    result.reason = 'browser_error';
    result.detail = String(error.message || error).slice(0, 400);
  } finally {
    console.log('GOOGLE_SEARCH_RESULT ' + JSON.stringify(result));
  }
}
