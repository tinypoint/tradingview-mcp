---
name: tradingview-news
description: Search TradingView Desktop news-flow headlines for a requested exchange-qualified instrument and keyword.
---

Use `node /Users/zz/Projects/tradingview-mcp-repos/harshil1502-tradingview-mcp/dist/index.js news-filter EXCHANGE:SYMBOL KEYWORD [COUNT]`, for example `news-filter NYSE:CLF steel 10`. Use an empty quoted keyword to return all scanned titles. Count defaults to 10, maximum 50; it limits results, not scanning. The command changes the existing news-flow tab's instrument and clears URL filters, while leaving the chart alone. It scans up to 12 virtualized pages and matches the keyword in titles only; it reports the number scanned and `complete:false`. It does not search full text or all history; no matches do not prove no relevant news exists. An empty page may be reported as unavailable. Exactly one news-flow tab and local CDP 9222 are required. Output is JSON; report titles, sources, times, links, and coverage limitations.
