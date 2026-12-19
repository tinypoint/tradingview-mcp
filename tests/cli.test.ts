import { describe, expect, test } from 'vitest';
import { runCommand } from '../src/cli/commands.js';
describe('CLI input validation', () => {
  test('rejects invalid bar counts and timeframe without contacting TradingView', async () => {
    await expect(runCommand(['ohlcv','5001'])).rejects.toThrow();
    await expect(runCommand(['set-timeframe','bad'])).rejects.toThrow();
  });
  test('rejects invalid instrument and extra arguments', async () => {
    await expect(runCommand(['news-instrument','CLF'])).rejects.toThrow();
    await expect(runCommand(['state','unexpected'])).rejects.toThrow('Usage:');
  });
});
