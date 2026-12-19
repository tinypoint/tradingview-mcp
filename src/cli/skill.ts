import { formatWebCommand, isWebCommand, PACKAGE_VERSION, reportCliError, WEB_USAGE } from './web-cli.js';

const usage = `tradingview v${PACKAGE_VERSION}

USAGE
${WEB_USAGE.replaceAll('tradingview-mcp', 'tradingview')}
  tradingview --help, -h
  tradingview --version, -v

Requires Node.js 20+. Browser commands also require Ego Lite and ego-browser on PATH.
The repository's tradingview-mcp entry point provides Desktop commands and MCP.
`;

async function main(args: string[]): Promise<void> {
  if (Number(process.versions.node.split('.')[0]) < 20) throw new Error('TradingView requires Node.js 20 or later.');
  const [command] = args;
  if (command === undefined || ['--help', '-h', 'help'].includes(command)) {
    process.stdout.write(usage);
  } else if (['--version', '-v', 'version'].includes(command)) {
    process.stdout.write(PACKAGE_VERSION + '\n');
  } else if (isWebCommand(command)) {
    process.stdout.write(await formatWebCommand(args));
  } else {
    throw new Error('Unknown command for the TradingView Skill. Run tradingview --help for supported commands.');
  }
}

main(process.argv.slice(2)).catch(reportCliError);
