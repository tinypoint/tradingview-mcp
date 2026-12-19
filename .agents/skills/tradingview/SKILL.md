---
name: tradingview
description: Use the local TradingView Desktop CLI to read chart state and OHLCV, change chart symbol or timeframe when requested, and inspect instrument news.
---

# TradingView Desktop

Use the CLI from this repository: `node /Users/zz/Projects/tradingview-mcp-repos/harshil1502-tradingview-mcp/dist/index.js`. If the build is absent, run `npm ci` and `npm run build` in the repository. TradingView Desktop must be running with CDP on localhost:9222; run `node dist/index.js doctor` in the repository to diagnose.

- `state` reads the chart; `ohlcv 100` reads up to the requested count (1–5000) of bars already loaded. Fewer may be available.
- `set-symbol NASDAQ:AAPL` and `set-timeframe 1d` change the user's chart. Run only when the user requests that change. These rely on undocumented TradingView internals and may fail or return before data finishes loading; verify the resulting chart state.
- `news-instrument NYSE:CLF 20` changes the existing news-flow tab's instrument filter and clears its URL filters; it collects at most 50 rendered headlines via bounded scrolling, not complete historical or full-text results. Empty pages may be reported as unavailable. `news-search QUERY 10` matches only currently rendered headlines and preserves the current filter. Report scope and source timestamps.
- Responses are JSON on stdout; errors are JSON on stderr with nonzero exit. The `doctor` command is human-readable. No command places trades.
- With multiple chart pages, set `TV_MCP_TARGET` to the intended chart CDP ID; the CLI does not infer first-tab order. Instrument news requires exactly one news-flow tab. Target IDs may change after restart.
