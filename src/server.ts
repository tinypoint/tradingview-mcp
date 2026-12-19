/**
 * MCP server setup. Wires the typed tools from src/tools to the Model Context
 * Protocol SDK and exposes them over stdio transport.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { CdpClient } from './connection/cdp.js';
import { TradingViewPage } from './connection/tradingview.js';
import { TOOLS } from './tools/index.js';
import { newsSearchInput, searchLoadedNews, newsInstrumentInput, searchInstrumentNews } from './tools/news.js';
import { CdpConnectOptionsSchema } from './types.js';

export interface ServerOptions {
  cdpHost?: string;
  cdpPort?: number;
  cdpTargetId?: string;
}

export function createServer(options: ServerOptions = {}): Server {
  const cdpOpts = CdpConnectOptionsSchema.parse({
    host: options.cdpHost ?? 'localhost',
    port: options.cdpPort ?? 9222,
    targetId: options.cdpTargetId,
  });

  const cdp = new CdpClient(cdpOpts);
  const page = new TradingViewPage(cdp);

  const server = new Server(
    {
      name: 'tradingview-mcp',
      version: '0.1.0',
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [...TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: zodToJsonSchema(t.input, { target: 'jsonSchema7' }),
    })), { name: 'news_search', description: 'Search titles of currently rendered news-flow headlines only; not a historical or full-feed search.', inputSchema: zodToJsonSchema(newsSearchInput, { target: 'jsonSchema7' }) }, { name: 'news_instrument', description: 'Apply an exchange-qualified symbol filter to the open news-flow tab and collect bounded headlines. This changes the news tab filter.', inputSchema: zodToJsonSchema(newsInstrumentInput, { target: 'jsonSchema7' }) }],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    if (request.params.name === 'news_instrument') {
      const parsed = newsInstrumentInput.parse(request.params.arguments ?? {});
      const result = await searchInstrumentNews(parsed, cdpOpts.host, cdpOpts.port);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }
    if (request.params.name === 'news_search') {
      const parsed = newsSearchInput.parse(request.params.arguments ?? {});
      const result = await searchLoadedNews(parsed, cdpOpts.host, cdpOpts.port);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }
    const tool = TOOLS.find((t) => t.name === request.params.name);
    if (!tool) {
      throw new Error(`Unknown tool: ${request.params.name}`);
    }

    const parsed = tool.input.safeParse(request.params.arguments ?? {});
    if (!parsed.success) {
      throw new Error(
        `Invalid input for ${tool.name}: ${parsed.error.message}`,
      );
    }

    const result = await tool.handler(parsed.data, page);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(result, null, 2),
        },
      ],
    };
  });

  // Best-effort cleanup on process exit.
  const cleanup = () => {
    cdp.close().catch(() => undefined);
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  process.on('exit', cleanup);

  return server;
}

export async function startStdioServer(options: ServerOptions = {}): Promise<void> {
  const server = createServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
