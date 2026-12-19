---
name: tradingview-candles
description: Fetch TradingView Desktop OHLCV bars for a requested instrument and timeframe using the local CLI.
---

Use `node /Users/zz/Projects/tradingview-mcp-repos/harshil1502-tradingview-mcp/dist/index.js candles EXCHANGE:SYMBOL TIMEFRAME [COUNT]`, for example `candles NYSE:CLF 1d 100`. Count defaults to 100 and is limited to 5000. Supported timeframes include 5m, 15m, 1h and 1d. The command changes the current chart symbol and timeframe; perform it only when the user's request authorizes that change. It waits for loaded bars and verifies the requested exchange and resolution, and reports both resolved and displayed symbols, actual count, and time range. The displayed market may differ from the resolved exchange. Only loaded bars are returned, so the count can be smaller than requested. Multiple charts require TV_MCP_TARGET; no tab order is inferred. TradingView Desktop must run with localhost CDP 9222. Errors are JSON on stderr.
