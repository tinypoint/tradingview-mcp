import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const prefix = 'TV_MCP_EGO_RESULT ';
type Snapshot = { status: string };
type Receipt<T> = { snapshot?: T; error?: string; opened?: boolean; handoff?: boolean };

function round(code: string, timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('ego-browser', ['nodejs'], { timeout, maxBuffer: 2 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(error.code === 'ENOENT' ? 'ego-browser is not on PATH. Start Ego Lite and make its CLI available.' :
          error.killed ? 'Ego Lite did not respond before the timeout.' : 'Ego Lite could not run the browser command. Check that it is open and connected.'));
      } else resolve(stdout + '\n' + stderr);
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end('(async () => {\n' + code + '\n})().catch(e => {console.error(e.message);process.exitCode=1;});');
  });
}

/** Only fixed page readers are executed. URLs and arguments enter as JSON data. */
export async function readEgoPage<T extends Snapshot>(
  label: string, url: string, reader: string, args: object = {}, options: { returnOnReady?: boolean } = {},
): Promise<T> {
  const name = 'TradingView ' + label + ' ' + randomUUID().slice(0, 8);
  const script = `
const receipt = {};
try {
  const task = await createTaskSpace(${JSON.stringify(name)});
  receipt.opened = true;
  const page = task.page('p1');
  await page.goto(${JSON.stringify(url)}, { waitUntil: 'domcontentloaded', timeout: 12000 });
  const read = ${reader};
  const deadline = Date.now() + 11000;
  let previous = null;
  do {
    const snapshot = await page.evaluate(read, ${JSON.stringify(args)});
    if (snapshot.status === 'login' || snapshot.status === 'verification') {
      receipt.snapshot = snapshot;
      receipt.handoff = true;
      try { await task.handOff(); }
      catch { receipt.error = 'Ego Lite did not confirm handoff. Check the browser tab for the required sign-in or verification.'; }
      break;
    }
    if (${options.returnOnReady === true} && snapshot.status === 'ready') {
      receipt.snapshot = snapshot;
      break;
    }
    const key = JSON.stringify(snapshot);
    if (snapshot.status !== 'loading' && key === previous) {
      receipt.snapshot = snapshot;
      break;
    }
    previous = key;
    if (Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 350));
  } while (Date.now() < deadline);
  receipt.snapshot ??= {status:'unavailable'};
} catch (error) {
  receipt.error = String(error.message || error).slice(0, 300);
}
console.log(${JSON.stringify(prefix)} + JSON.stringify(receipt));
`;
  let receipt: Receipt<T> | undefined;
  try {
    const output = await round(script, 26000);
    const line = output.split('\n').find(s => s.startsWith(prefix));
    if (!line) throw new Error('Ego Lite did not return a page result.');
    receipt = JSON.parse(line.slice(prefix.length)) as Receipt<T>;
    if (receipt.error) throw new Error(receipt.error);
    if (!receipt.snapshot) throw new Error('Ego Lite returned an incomplete page result.');
    return receipt.snapshot;
  } finally {
    if (!receipt?.handoff && (receipt?.opened || !receipt)) {
      await round(`
const entry = (await listTaskSpaces()).find(space => space.name === ${JSON.stringify(name)});
if (entry?.ownership === 'agent') {
  const task = await useTaskSpace(entry.name);
  await task.finish({keep: []});
}
`, 6000).catch(() => {
        if (receipt?.opened) process.stderr.write('Could not confirm cleanup of the Ego Lite tab: ' + name + '\n');
      });
    }
  }
}

// Embedded inside page readers because Ego Lite serializes each callback.
export const pageGate = String.raw`
function pageGate() {
  if (/^\/(?:accounts?\/)?(?:sign-?in|log-?in)(?:\/|$)/i.test(location.pathname)) return 'login';
  if (document.querySelector('#challenge-form, #challenge-stage, iframe[src*="challenges.cloudflare.com"]') ||
      /^(?:Just a moment|Attention Required|Security Check)/i.test(document.title)) return 'verification';
  for (const dialog of document.querySelectorAll('[role="dialog"], [aria-modal="true"], dialog[open]')) {
    if (!dialog.getClientRects().length || dialog.closest('[hidden],[inert],[aria-hidden="true"]') ||
        getComputedStyle(dialog).visibility !== 'visible') continue;
    const text = dialog.innerText || '';
    if (/sign in|log in|登录|登入|ログイン/i.test(text) && /account|continue|password|email|登录|登入|ログイン/i.test(text)) return 'login';
    if (/verify (?:that )?you are human|captcha|人机验证|人間である/i.test(text)) return 'verification';
    return 'restricted';
  }
  return null;
}
`;
