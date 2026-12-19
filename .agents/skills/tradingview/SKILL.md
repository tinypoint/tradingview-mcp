---
name: tradingview
description: Read TradingView candles, instrument news, US fundamentals, and limited event dates using the local CLI.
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

`node dist/index.js news-filter EXCHANGE:SYMBOL [COUNT]` retrieves a TradingView news batch without changing the chart or news tab. Count defaults to 10 and is capped at 50. Keyword, time filtering and desktop mode were removed from this command; old calls fail explicitly. The actual scan count and observed timestamp range are reported with `complete:false`: neither an empty result nor the returned date range proves complete history. Examples:

```sh
node dist/index.js news-filter NYSE:CLF 10 --json
node dist/index.js news-story tradingview:9c5dd7fe20659:0 -j
```

Use each result's ID with `news-story ID`; this distinguishes body, summary and restricted/unavailable content. Never describe a summary as the full article; even the provided body may be incomplete. For story only, `--desktop` uses the existing TradingView news page context and requires exactly one news page. Anonymous access is otherwise used.

## Fundamentals and events

```sh
node dist/index.js fundamentals NASDAQ:TSLA --json
node dist/index.js fundamentals AMEX:SPY
node dist/index.js calendar NYSE:CLF -j
```

`fundamentals EXCHANGE:SYMBOL` returns the anonymous TradingView US stock scanner's available market capitalization, valuation, earnings, quarterly revenue and net income, report period end and missing values. This is a small snapshot, not complete statements; missing values do not identify why they are absent, and ETFs may have many missing fields. Returned fields can be delayed, revised or unavailable. `calendar EXCHANGE:SYMBOL` currently checks only the scanner's next earnings release and returns it in UTC if future. It does not include dividends, splits or macro events and is not a complete calendar; an empty list does not prove no events exist. Both use the US scanner and support NYSE, NASDAQ, AMEX, NYSEARCA and BATS tickers only; wrong exchange produces no match. They do not alter chart state.

News, story, fundamentals and calendar use compact text by default; add `--json` or `-j` for JSON. Errors go to stderr with a nonzero exit status. Chart commands retain JSON output; `doctor` remains human-readable.
