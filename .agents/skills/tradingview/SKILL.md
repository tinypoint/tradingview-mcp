---
name: tradingview
description: Read TradingView Desktop candlestick data and search instrument news using the local CLI.
---

# TradingView

Use `node /Users/zz/Projects/tradingview-mcp-repos/harshil1502-tradingview-mcp/dist/index.js`. TradingView Desktop must be running with CDP on localhost:9222. If necessary, run `npm ci` and `npm run build` in the repository; `node dist/index.js doctor` diagnoses the connection.

Resolve the requested instrument to an exchange-qualified TradingView symbol before running a command. For example, Cleveland-Cliffs common stock is `NYSE:CLF`; CLF alone can refer to other instruments. Use an explicit symbol supplied by the user; if the intended company, listing or exchange is ambiguous, ask instead of guessing. Do not silently treat the chart's displayed data source as the requested exchange: report the resolved and displayed symbols when they differ.

## Candles

`node dist/index.js candles EXCHANGE:SYMBOL TIMEFRAME [COUNT]` switches the current chart to the requested symbol and timeframe, waits for data and checks the resolved symbol and timeframe. Count defaults to 100 and is capped at 5000. Supported timeframes are 1m, 3m, 5m, 15m, 30m, 1h, 2h, 4h, 1d, 1w and 1M. For example, to get 200 15-minute Cleveland-Cliffs bars, run from the repository:

```sh
node dist/index.js candles NYSE:CLF 15m 200
```

This changes the chart; perform it only when the user's request authorizes that change. Report the actual count and returned time range; the command only returns bars currently loaded, which may be fewer than requested. If several chart pages are open, set `TV_MCP_TARGET` to the intended chart CDP target ID; no tab order is inferred and IDs can change after restart.

## News

`node dist/index.js news-filter EXCHANGE:SYMBOL [KEYWORD] [COUNT]` fetches a TradingView news API batch without changing the chart or news tab. Count defaults to 10 and is capped at 50; keyword matches headlines case-insensitively after fetching the full returned batch. For example:

```sh
node dist/index.js news-filter NYSE:CLF steel 10 --since 2026-12-01T00:00:00Z --until 2026-12-19T00:00:00Z --json
node dist/index.js news-story tradingview:9c5dd7fe20659:0 -j
```

`--since` is inclusive and `--until` exclusive. Both require ISO 8601 date-time with `Z` or an explicit offset; filtering is local to the returned batch, not server-side pagination. The result reports scanned count and observed timestamp range, with `complete:false`: neither an empty match nor a date range proves complete history. The `id` in each result is accepted by `news-story`. Default access is anonymous; add `--desktop` to use the existing TradingView news page's normal context, without bypassing access restrictions. Exactly one open news-flow page is required in desktop mode.

`news-story ID` distinguishes the API-provided body, summary and restricted or unavailable content. Never describe a summary as the full article; even an API-provided body is not guaranteed complete. Paywalled or restricted responses do not expose body text. For both news commands, output is compact text by default; add `--json` or `-j` for JSON. Errors go to stderr with a nonzero exit status. Chart commands retain their JSON output; `doctor` remains human-readable.
