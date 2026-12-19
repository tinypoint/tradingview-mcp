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

`node dist/index.js news-filter EXCHANGE:SYMBOL KEYWORD [COUNT]` sets the instrument on the existing news-flow tab and clears its URL filters; it does not change the chart. Count defaults to 10 and is capped at 50; it limits returned results, not the scan. For example, to find up to 10 CLF headlines mentioning steel:

```sh
node dist/index.js news-filter NYSE:CLF steel 10
```

Use an empty quoted keyword, as in `node dist/index.js news-filter NYSE:CLF '' 10`, to return scanned headlines without a keyword filter. The command searches titles only across at most 12 rendered pages, reports the number scanned and `complete:false`, and does not cover the full archive or article bodies. An empty match list does not establish that no relevant news exists. An empty feed can be reported as unavailable. Exactly one news-flow tab must be open. Report titles, sources, timestamps, links and coverage limitations.

CLI success is JSON on stdout; errors are JSON on stderr with nonzero exit status. `doctor` is human-readable.
