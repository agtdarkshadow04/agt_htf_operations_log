import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { ConfigError, DEFAULT_PORT, EDITABLE_SETTINGS, loadConfig, parseConfigText, resolveConfig } from '../config';

describe('config.yaml validation', () => {
  it('names the bad key for unknown keys and invalid values', () => {
    assert.throws(() => parseConfigText('server:\n  prot: 80\n'), (error: Error) =>
      error instanceof ConfigError && /server\.prot/.test(error.message));
    assert.throws(() => parseConfigText('site:\n  title: ""\n'), /site\.title/);
    assert.throws(() => parseConfigText('site:\n  supportUrl: javascript:alert(1)\n'), /site\.supportUrl/);
    assert.throws(() => parseConfigText('site:\n  historyAppUrl: javascript:alert(1)\n'), /site\.historyAppUrl/);
    assert.throws(() => parseConfigText(`site:\n  maintainerName: "${'x'.repeat(101)}"\n`), /site\.maintainerName/);
    assert.throws(() => parseConfigText('backup:\n  maxEntries: 0\n'), /backup\.maxEntries/);
    assert.throws(() => parseConfigText('altcha:\n  cost: 5000\n'), /altcha/, 'no anonymous writes, so no altcha keys');
    assert.throws(() => parseConfigText('a: [\n'), /not valid YAML/);
    assert.throws(() => parseConfigText('- 1\n'), /mapping/);
  });

  it('uses defaults when the file is missing or empty', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'htf-config-'));
    const missing = loadConfig(path.join(dir, 'missing.yaml'));
    assert.equal(missing.rawText, null);
    assert.equal(missing.port, 8083, 'the registry port (§2.1)');
    assert.equal(DEFAULT_PORT, 8083);
    assert.equal(path.basename(missing.databaseFile), 'agt-htf-operations-log.sqlite');
    writeFileSync(path.join(dir, 'config.yaml'), '# only comments\n');
    assert.deepEqual(loadConfig(path.join(dir, 'config.yaml')).file, {});
  });

  it('ships an example config that parses and documents every dashboard setting', () => {
    const text = readFileSync('config.example.yaml', 'utf8');
    const uncommented = text.split('\n').map((line) => line.replace(/^(\s*)# ?(?=[a-zA-Z]+:)/, '$1')).join('\n');
    parseConfigText(uncommented);
    for (const key of Object.keys(EDITABLE_SETTINGS)) {
      assert.ok(text.includes(`${key.split('.').pop()}:`), `${key} is documented`);
    }
  });

  it('has the HTF defaults for the site settings', () => {
    assert.equal(EDITABLE_SETTINGS['site.title'].default, 'HTF Operations Log');
    assert.equal(EDITABLE_SETTINGS['site.historyAppUrl'].default, 'https://history.nms-agt.com');
    assert.equal(EDITABLE_SETTINGS['site.maintainerName'].default, 'HTF Internal Records Division');
    assert.equal(EDITABLE_SETTINGS['site.htfUrl'].default, 'https://www.nms-htf.com');
    assert.equal(EDITABLE_SETTINGS['site.maintainerUrl'].default, 'https://www.nms-htf.com/about/divisions/internal-records');
    parseConfigText('site:\n  maintainerName: ""\n');
  });

  it('reads the listen address from AGT_HTF_OPERATIONS_LOG_SERVER_HOST unless config.yaml sets it (CFG-2)', () => {
    const env = { AGT_HTF_OPERATIONS_LOG_SERVER_HOST: '0.0.0.0' };
    assert.equal(resolveConfig({}, null, 'config.yaml', '/tmp', env).host, '0.0.0.0');
    assert.equal(resolveConfig({ server: { host: '127.0.0.2' } }, null, 'config.yaml', '/tmp', env).host, '127.0.0.2');
    assert.equal(resolveConfig({}, null, 'config.yaml', '/tmp', {}).host, '127.0.0.1');
  });
});
