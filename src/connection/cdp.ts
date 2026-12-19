/**
 * Chrome DevTools Protocol client. Wraps `chrome-remote-interface` with a
 * narrow, type-safe surface focused on the operations this MCP needs:
 *
 *   - locate the TradingView Desktop page among open targets
 *   - evaluate JS expressions in the page context
 *   - capture screenshots of the chart region
 *
 * No browser is launched here — TradingView Desktop must already be running
 * with `--remote-debugging-port=<port>`. This is the explicit user-opt-in
 * boundary that makes the integration safe.
 */

import CDP from 'chrome-remote-interface';
import {
  ConnectionError,
  TradingViewNotRunningError,
} from '../errors.js';
import type { CdpConnectOptions } from '../types.js';

/** A subset of CDP target metadata we care about. */
export interface CdpTarget {
  id: string;
  type: string;
  title: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

/** Classify only real TradingView URLs; news targets are kept separate for future tools. */
export function classifyTarget(target: CdpTarget): 'chart' | 'news' | 'other' {
  if (target.type !== 'page') return 'other';
  try {
    const url = new URL(target.url);
    if (url.protocol !== 'https:' || !(url.hostname === 'tradingview.com' || url.hostname.endsWith('.tradingview.com'))) return 'other';
    if (/^\/chart(?:\/|$)/.test(url.pathname)) return 'chart';
    if (/^\/news-flow(?:\/|$)/.test(url.pathname)) return 'news';
  } catch { /* Ignore malformed URLs. */ }
  return 'other';
}

export function selectChartTarget(targets: CdpTarget[], preferredTargetId?: string): CdpTarget {
  if (preferredTargetId) {
    const target = targets.find(t => t.id === preferredTargetId);
    if (!target) throw new ConnectionError(`No CDP target found with id "${preferredTargetId}".`);
    if (classifyTarget(target) !== 'chart') throw new ConnectionError(`CDP target "${preferredTargetId}" is not a TradingView chart page.`);
    return target;
  }
  const charts = targets.filter(t => classifyTarget(t) === 'chart');
  if (charts.length === 1) return charts[0]!;
  if (charts.length === 0) throw new ConnectionError('No TradingView chart page found; open a chart or set TV_MCP_TARGET.');
  throw new ConnectionError(`Multiple TradingView chart pages found (${charts.map(t => t.id).join(', ')}); set TV_MCP_TARGET to the desired chart. Tab order cannot be determined reliably.`);
}

export class CdpClient {
  private client: CDP.Client | null = null;
  private readonly host: string;
  private readonly port: number;
  private readonly preferredTargetId?: string;

  constructor(options: CdpConnectOptions) {
    this.host = options.host;
    this.port = options.port;
    this.preferredTargetId = options.targetId;
  }

  /**
   * Locate the TradingView page among the running Chromium/Electron targets.
   * Select a unique chart, or require an explicit target when ambiguous.
   */
  async findTradingViewTarget(): Promise<CdpTarget> {
    let targets: CdpTarget[];
    try {
      targets = (await CDP.List({
        host: this.host,
        port: this.port,
      })) as unknown as CdpTarget[];
    } catch (cause) {
      throw new TradingViewNotRunningError(this.port);
    }

    return selectChartTarget(targets, this.preferredTargetId);
  }

  /** Connect to the located TradingView target. Idempotent. */
  async connect(): Promise<void> {
    if (this.client) return;

    const target = await this.findTradingViewTarget();
    try {
      this.client = await CDP({
        host: this.host,
        port: this.port,
        target: target.id,
      });
      await this.client.Runtime.enable();
      await this.client.Page.enable();
    } catch (cause) {
      throw new ConnectionError(
        `Failed to attach to TradingView target ${target.id}.`,
        cause,
      );
    }
  }

  /** Close the underlying CDP socket. Safe to call multiple times. */
  async close(): Promise<void> {
    if (this.client) {
      await this.client.close();
      this.client = null;
    }
  }

  /**
   * Evaluate a JS expression in the TradingView page context and return the
   * result as a typed value. The expression should be self-contained and
   * synchronous; for async work, wrap in `(async () => { ... })()`.
   */
  async evaluate<T>(expression: string): Promise<T> {
    await this.connect();
    if (!this.client) {
      throw new ConnectionError('CDP client unexpectedly null after connect()');
    }
    const result = await this.client.Runtime.evaluate({
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new ConnectionError(
        `Page-side evaluation failed: ${result.exceptionDetails.text}`,
        result.exceptionDetails,
      );
    }
    return result.result.value as T;
  }

  /** Capture a screenshot of the entire viewport as a base64 PNG. */
  async screenshot(): Promise<string> {
    await this.connect();
    if (!this.client) {
      throw new ConnectionError('CDP client unexpectedly null after connect()');
    }
    const { data } = await this.client.Page.captureScreenshot({
      format: 'png',
      fromSurface: true,
    });
    return data;
  }
}
