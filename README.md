# tradingview-mcp

```
tradingview-mcp/  v0.1   ──────────────────────────────────────────────────
```

A focused, type-safe **MCP server** that lets [Claude Code](https://claude.ai/code) (or any MCP-compatible client) drive a locally-running **TradingView Desktop** application — read chart state, change symbols and timeframes, fetch OHLCV bars, capture screenshots.

The [TradingView skill](.agents/skills/tradingview/SKILL.md) also provides standalone CLI commands using TradingView web pages and APIs. See [CLI](#cli) for setup and data coverage.

> [!IMPORTANT]
> **This project is not affiliated with, endorsed by, or associated with TradingView Inc.** It is a personal-use bridge that interacts with your locally running TradingView Desktop application via the Chrome DevTools Protocol — the same standard debug interface built into Slack, VS Code, Discord, and every other Electron app.

> [!IMPORTANT]
> Desktop MCP features use your existing TradingView Desktop session and its entitlements. Standalone web and API commands use the availability of their respective sources.

> [!NOTE]
> **All processing is local.** No TradingView data is transmitted, stored, or redistributed by this tool. Your charts, your data, your machine.

> [!CAUTION]
> TradingView's internal page API is undocumented. It can change between Desktop releases. Pin a working TradingView Desktop version if you want stability, and check the [version compatibility](#version-compatibility) note before upgrading.

---

## What it does

Wraps the TradingView Desktop chart in a small set of well-defined MCP tools. Tools are typed end-to-end with [Zod](https://zod.dev) schemas, validated at the boundary, and surface useful error messages when something goes wrong.

```
                  ┌───────────────┐
                  │ Claude Code   │
                  │ (or any MCP   │
                  │  client)      │
                  └───────┬───────┘
                          │ stdio (MCP)
                          ▼
                  ┌───────────────┐
                  │tradingview-mcp│
                  └───────┬───────┘
                          │ Chrome DevTools Protocol
                          ▼
                  ┌───────────────┐
                  │ TradingView   │
                  │ Desktop       │
                  │ (--remote-    │
                  │  debugging-   │
                  │  port=9222)   │
                  └───────────────┘
```

---

## Why another TradingView integration?

Existing TradingView automation projects exist. This one is deliberately scoped down:

- **12 tools, not 78.** Every tool is documented, typed, and tested.
- **Strict TypeScript.** No `any`, no implicit returns, `noUncheckedIndexedAccess` on.
- **One responsibility per file.** Connection, page, tools, and server are separate layers — version drift only requires fixing one spot.
- **Typed errors.** `ConnectionError`, `ToolExecutionError`, `ChartStateError` etc. with actionable messages.
- **`tradingview-mcp doctor`.** A diagnostic command that tells you exactly what's wrong with your setup.

Use this if you want a small, predictable surface you can read in an afternoon. Use the kitchen-sink alternatives if you want every TradingView feature wrapped.

---

## Install

Requires Node.js 20+.

```bash
npm install -g tradingview-mcp
# or, in a project:
npm install tradingview-mcp
```

For development:

```bash
git clone https://github.com/harshil1502/tradingview-mcp.git
cd tradingview-mcp
npm install
npm run build
```

---

## Agent skills

- [TradingView](.agents/skills/tradingview/SKILL.md) ships a standalone CLI for candles, news, fundamentals and calendars.
- [X Search](.agents/skills/x-search/SKILL.md) searches X and reads individual posts, quotes, and optional conversation replies.
- [Google Search](.agents/skills/google-search/SKILL.md) finds organic Google web results and reads visible text from public pages.
- [Reddit Search](.agents/skills/reddit-search/SKILL.md) reads the first rendered batch of Reddit post search results in Ego Lite.
- [Market News Sweep](.agents/skills/market-news-sweep/SKILL.md) gathers RSS news, Hacker News results, SEC filings and US regulatory market data. The upstream news fetcher retains its [Apache 2.0 license](.agents/skills/market-news-sweep/LICENSE-APACHE-2.0).

To use the skills across projects, run the commands you need from the repository root. If a skill is already installed, review that copy before replacing it.

```sh
mkdir -p "$HOME/.agents/skills"
ln -s "$PWD/.agents/skills/tradingview" "$HOME/.agents/skills/tradingview"
ln -s "$PWD/.agents/skills/x-search" "$HOME/.agents/skills/x-search"
ln -s "$PWD/.agents/skills/google-search" "$HOME/.agents/skills/google-search"
ln -s "$PWD/.agents/skills/reddit-search" "$HOME/.agents/skills/reddit-search"
ln -s "$PWD/.agents/skills/market-news-sweep" "$HOME/.agents/skills/market-news-sweep"
```

X, Google, and Reddit search use Python 3 and a running Ego Lite session with `ego-browser` on PATH. X uses your existing login. Market News Sweep uses Python 3 and also uses Ego Lite for SEC full-text search. Start a new agent session if the skills list was already loaded.

To read a Google result, pass its original URL to the same command. Use `--json` or `-j` for structured output.

```sh
~/.agents/skills/google-search/scripts/google-search --read 'https://docs.python.org/3/library/pathlib.html'
```

The reader accepts public HTTP(S) URLs on standard ports and checks redirect destinations. It extracts up to 20,000 characters of rendered HTML text with site JavaScript disabled. Pages that depend on scripts may be incomplete or empty. A detected sign-in, subscription, or verification prompt returns a status with no page text.

## Desktop MCP setup — three steps

### 1. Quit any running TradingView Desktop

Otherwise the debug port can't be enabled.

### 2. Launch TradingView Desktop with the debug port enabled

**macOS:**

```bash
open -a "TradingView" --args --remote-debugging-port=9222
```

**Windows:**

```powershell
& "C:\Users\<you>\AppData\Local\Programs\TradingView\TradingView.exe" --remote-debugging-port=9222
```

**Linux:**

```bash
tradingview --remote-debugging-port=9222
```

> [!NOTE]
> The `--remote-debugging-port` flag is a standard Chromium debug flag. It is opt-in and disabled by default. Nothing happens without you explicitly passing it.

### 3. Verify the connection

```bash
tradingview-mcp doctor
```

If everything is wired up, you'll see something like:

```
tradingview-mcp · doctor
─────────────────────────────────────────────
[ok]  CDP endpoint reachable on localhost:9222
[ok]  TradingView page found (NASDAQ:AAPL · 1h)
[ok]  tvWidget detected — chart state readable
─────────────────────────────────────────────
ready.
```

---

## Use with Claude Code

Add this to your Claude Code MCP config (`~/.claude/mcp.json` or project `.mcp.json`):

```json
{
  "mcpServers": {
    "tradingview": {
      "command": "tradingview-mcp",
      "env": {
        "TV_MCP_PORT": "9222"
      }
    }
  }
}
```

Restart Claude Code. The tools below will be available.

---

## Tools

| Tool | Description |
|---|---|
| `chart_get_state` | Read current symbol, timeframe, visible studies, last price |
| `chart_set_symbol` | Change the active symbol (e.g. `NASDAQ:AAPL`, `NSE:RELIANCE`) |
| `chart_set_timeframe` | Change resolution (`1m`, `5m`, `1h`, `1d`, etc.) |
| `chart_get_ohlcv` | Fetch up to 5,000 most-recent OHLCV bars from the active chart |
| `news_search` | Match a keyword against titles of currently rendered news-flow headlines (max 20 results) |
| `news_instrument` | Filter the open news-flow tab by exchange-qualified instrument and collect up to 50 headlines |

More tools coming — see [`docs/roadmap.md`](docs/roadmap.md).

### Example session

```
You:    What's the chart showing?
Claude: [calls chart_get_state]
        Showing NASDAQ:AAPL on 1h timeframe with EMA20, EMA50.
        Last price 187.42.

You:    Switch to BTCUSDT 4h and pull the last 200 bars.
Claude: [calls chart_set_symbol, chart_set_timeframe, chart_get_ohlcv]
        Done. Range: 187 days. Open at start: 62,440.
        Close at end: 67,830. +8.6%.
```

---

## Configuration

| Env var | Default | Description |
|---|---|---|
| `TV_MCP_HOST` | `localhost` | CDP host |
| `TV_MCP_PORT` | `9222` | CDP debug port |
| `TV_MCP_TARGET` | (auto-detect) | Explicit chart CDP target ID — required when multiple chart pages are open |

The default selects the only `/chart/` page, regardless of CDP listing order. If multiple chart pages are open, it reports their target IDs and requires `TV_MCP_TARGET`; it does not infer desktop tab order. Target IDs may change after a restart. News-flow pages are classified separately and are not chart targets. `news_search` requires exactly one open news-flow page and searches only the currently rendered headlines, respecting existing page filters; it is not a historical or full-feed search. It returns titles, links, provider, and time, not full articles. `news_instrument` changes the news tab filter to the specified exchange-qualified symbol (for example `NYSE:CLF`), clears other URL filters, and scrolls a bounded number of pages; results are not exhaustive and an empty feed may be reported as unavailable.

---

## CLI

Copy the entire `.agents/skills/tradingview` directory to use the Skill independently. It contains `SKILL.md` and the executable `scripts/tradingview`. Run the executable from any working directory with Node.js 20+. For browser commands, start Ego Lite and make `ego-browser` available on PATH.

```sh
~/.agents/skills/tradingview/scripts/tradingview candles NYSE:CLF 1d 100
~/.agents/skills/tradingview/scripts/tradingview news-filter NYSE:CLF 10 --json
```

`candles EXCHANGE:SYMBOL TIMEFRAME [count]` reads a temporary official TradingView public chart widget in Ego Lite. It checks the exact listing and timeframe before returning the latest loaded bars in the usual JSON envelope. The widget is independent of saved layouts. The default request is 100 bars and the accepted range is 1–5000. `loaded_count`, `count` and `range` report the snapshot's coverage. The widget may load fewer bars than requested or lack a symbol available on other TradingView surfaces. `actual.displayedSymbol` and `market_data` describe the widget's feed, session and any reported delay. A null delay means unknown, and the newest bar may still be forming.

Use the repository CLI (`node dist/index.js` after `npm run build`) for MCP, `doctor` and desktop CDP commands such as `state`, `ohlcv`, `set-symbol`, `set-timeframe`, `news-instrument` and `news-search`. The repository CLI also accepts the Skill's web and API commands. See the [TradingView skill](.agents/skills/tradingview/SKILL.md) for supported timeframes and output details.

## Development

```bash
npm install
npm run build         # tsc to dist/
npm run build:skill   # regenerate the standalone Skill executable
npm run dev           # tsc --watch
npm test              # vitest run
npm run test:coverage # with v8 coverage report
npm run typecheck     # tsc --noEmit
```

After changing the web or API CLI, regenerate and commit `.agents/skills/tradingview/scripts/tradingview` alongside the source. Its header includes the project and bundled Zod licenses.

The codebase has four layers:

```
src/
├── index.ts              entry — reads env, starts stdio server
├── server.ts             MCP server, tool registration, request handlers
├── errors.ts             typed error classes
├── types.ts              shared types + Zod schemas
├── connection/
│   ├── cdp.ts            CDP client wrapper (chrome-remote-interface)
│   └── tradingview.ts    TradingView-page interactions (all evaluated JS lives here)
└── tools/
    ├── index.ts          tool registry
    └── chart.ts          chart_* tools
```

To add a tool:

1. Create a new file under `src/tools/` (or extend an existing one).
2. Export `<name>Input` and `<name>Output` Zod schemas plus the handler function.
3. Add the entry to `TOOLS` in `src/tools/index.ts`.
4. Add a test under `tests/`.

That's it — auto-registered, auto-validated, auto-introspectable.

---

## Version compatibility

| TradingView Desktop | tradingview-mcp | Status |
|---|---|---|
| 2026.x.x | 0.1.x | Tested |

If TradingView updates and tools start failing, check `connection/tradingview.ts` first — that's the single file that knows about TradingView's internal API.

---

## Disclaimer

This software is provided "as is" without warranty of any kind. By running it, you acknowledge:

- You are using your own paid TradingView Desktop instance, against your own data.
- You enabled the Chrome DevTools debug port yourself.
- TradingView's internal API is undocumented and may break.
- Nothing in this software guarantees correctness of trading decisions made by an AI agent on top of it. **Use it on a paper account before letting it touch real capital.**

---

## License

[MIT](LICENSE) © 2026 Harshil Patel

---

## Acknowledgments

This is a fresh implementation — built from scratch with the goal of being small, well-typed, and easy to read. If you've worked on similar tools in this space, thanks for paving the way.

### News CLI

`news-filter NYSE:CLF 10 [--json|-j]` reads one news API batch and reports the number scanned and the observed date range. `news-story ID [--json|-j]` starts with the news API. When the response contains only a headline or summary, or the API body is restricted or missing, the command opens the TradingView article from the API's validated path in Ego Lite. It reads visible paragraphs only when page access and visibility can be verified. API `access`, `permission` and `body` stay separate from `page_access`, `page_body` and `page_source`. Neither body is guaranteed complete. If the API response cannot provide the article's identity or path, a browser fallback cannot supply it.

`calendar economic [--since ISO] [--until ISO] [--json|-j]` opens the web calendar in Ego Lite and reads the currently loaded rows. It reports UTC timestamps, calendar context, loaded range, and actual, forecast and prior values. Filters and virtualization limit coverage. Date bounds filter loaded rows only, inclusive for `--since` and exclusive for `--until`, with an explicit timezone. Results always report `complete:false`, including when a bound matches no rows.

The web calendar, article fallback and candle reader require a running Ego Lite session and `ego-browser` on PATH. The commands close their temporary browser spaces after reading. If sign-in or verification is required, the CLI withholds data and leaves the tab available for manual action.

`fundamentals NASDAQ:TSLA [--json|-j]` returns a limited US scanner snapshot. `calendar earnings NYSE:CLF [--json|-j]` checks the next earnings date. Dividend and IPO calendars are not implemented. These commands default to text.
