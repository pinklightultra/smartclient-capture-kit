#!/usr/bin/env node
/**
 * unit-test.js -- focused tests for setup, config resolution and saved sessions.
 *
 * These paths do not need a live application or a browser. The browser guard and
 * capture flow stay covered by scripts/smoke-test.js.
 *
 * Run: node scripts/unit-test.js
 */
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const setup = require('../setup');
const config = require('../lib/config');
const session = require('../lib/session');

let pass = 0;
let fail = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
    pass += 1;
  } catch (e) {
    console.error(`FAIL ${name}\n     ${e.stack || e.message}`);
    fail += 1;
  }
}

async function quiet(fn) {
  const originalLog = console.log;
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.log = originalLog;
  }
}

function runNode(script, env = {}) {
  return spawnSync(process.execPath, ['-e', script], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf-8',
  });
}

async function main() {
  // ---------------------------------------------------------------- config helpers
  await test('merge deep-merges objects, replaces arrays and ignores override $comment', () => {
    const base = { a: { b: 1, c: [1, 2] }, $comment: 'base' };
    const merged = config.merge(base, { a: { d: 2, c: [3] }, $comment: 'override', z: true });
    assert.deepEqual(merged, { a: { b: 1, c: [3], d: 2 }, $comment: 'base', z: true });
    assert.deepEqual(base, { a: { b: 1, c: [1, 2] }, $comment: 'base' });
  });

  await test('resolvePath keeps absolute paths and joins relative paths to the repo root', () => {
    assert.equal(config.resolvePath('screenshots'), path.join(config.ROOT, 'screenshots'));
    const absolute = path.join(os.tmpdir(), 'capture-absolute-test');
    assert.equal(config.resolvePath(absolute), absolute);
  });

  await test('envLabel falls back for unnamed hosts and IP addresses', () => {
    assert.equal(config.envLabel('https://staging.example.com/app'), 'staging');
    assert.equal(config.envLabel('http://10.1.2.3:8080/'), '10-1-2-3');
    assert.equal(config.envLabel('not a url'), 'unknown');
  });

  // ---------------------------------------------------------------- config in a child process
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-unit-test-'));
  try {
    const configFile = path.join(tmp, 'capture.json');
    fs.writeFileSync(configFile, JSON.stringify({
      $comment: ['kept by setup and ignored by merge'],
      environments: {
        staging: { url: 'https://staging.example.com', description: 'Staging' },
        qa: { url: 'https://qa.example.com' },
      },
      capture: { outputDir: 'shots-test' },
      redaction: { columnLabels: ['Client', 'Member'] },
    }, null, 2));

    const probe = [
      "const cfg = require('./lib/config');",
      "const env = cfg.loadEnvironments();",
      "console.log(JSON.stringify({",
      "  hasStaging: Object.prototype.hasOwnProperty.call(env, 'staging'),",
      "  url: cfg.resolveUrl(['--env', 'staging']),",
      "  explicit: cfg.resolveUrl(['--url', 'https://direct.example.com']),",
      "  credsEnv: cfg.resolveCreds([]),",
      "  credsCli: cfg.resolveCreds(['--user', 'cli-user', '--pass', 'cli-pass']),",
      "  outputDir: cfg.config().capture.outputDir,",
      "  cropKept: cfg.config().capture.crop,",
      "  labels: cfg.config().redaction.columnLabels,",
      "  identityPrefix: cfg.config().redaction.identityPrefix,",
      "  commentIgnored: !Object.prototype.hasOwnProperty.call(cfg.config(), '$comment'),",
      "  configFile: cfg.CONFIG_FILE,",
      "}));",
    ].join('\n');
    const probeRun = runNode(probe, {
      CAPTURE_CONFIG: configFile,
      CAPTURE_USER: 'env-user',
      CAPTURE_PASS: 'env-pass',
    });
    await test('lib/config merges a partial config file over defaults and resolves URLs', () => {
      assert.equal(probeRun.status, 0, probeRun.stderr);
      const out = JSON.parse(probeRun.stdout.trim().split('\n').pop());
      assert.equal(out.hasStaging, true);
      assert.equal(out.url, 'https://staging.example.com');
      assert.equal(out.explicit, 'https://direct.example.com');
      assert.equal(out.outputDir, 'shots-test');
      assert.deepEqual(out.cropKept, { left: 0, top: 56, width: 1440, height: 844 });
      assert.deepEqual(out.labels, ['Client', 'Member']);
      assert.equal(out.identityPrefix, 'ID:');
      assert.equal(out.commentIgnored, true);
      assert.equal(out.configFile, configFile);
    });

    await test('resolveCreds prefers CLI arguments, then environment variables', () => {
      const out = JSON.parse(probeRun.stdout.trim().split('\n').pop());
      assert.deepEqual(out.credsEnv, { user: 'env-user', pass: 'env-pass' });
      assert.deepEqual(out.credsCli, { user: 'cli-user', pass: 'cli-pass' });
    });

    const unknown = runNode(
      "const cfg = require('./lib/config'); cfg.resolveUrl(['--env', 'missing']);",
      { CAPTURE_CONFIG: configFile },
    );
    await test('resolveUrl exits for an unknown environment and lists the configured ones', () => {
      assert.equal(unknown.status, 1);
      assert.match(unknown.stderr, /Unknown environment: "missing"/);
      assert.match(unknown.stderr, /Available: staging, qa/);
    });

    // ---------------------------------------------------------------- setup
    await test('validateBaseUrl accepts http(s) and trims whitespace', () => {
      assert.equal(setup.validateBaseUrl('  https://example.com/app  '), 'https://example.com/app');
      assert.equal(setup.validateBaseUrl('http://localhost:8080'), 'http://localhost:8080');
      assert.throws(() => setup.validateBaseUrl('ftp://example.com'), /must start with http/);
      assert.throws(() => setup.validateBaseUrl(''), /must start with http/);
    });

    await test('upsertEnvironment rejects empty names and writes url/description', () => {
      const cfg = { environments: {} };
      assert.throws(() => setup.upsertEnvironment(cfg, ' ', 'https://example.com', ''), /short name/);
      setup.upsertEnvironment(cfg, 'dev', 'https://dev.example.com', 'Dev');
      setup.upsertEnvironment(cfg, 'plain', 'https://plain.example.com', '');
      assert.deepEqual(cfg.environments.dev, { url: 'https://dev.example.com', description: 'Dev' });
      assert.deepEqual(cfg.environments.plain, { url: 'https://plain.example.com' });
    });

    const dotenvFile = path.join(tmp, '.env');
    await test('setupCredentials creates .env with the names config reads', async () => {
      const answers = ['alice', 's3cret'];
      const ask = async () => answers.shift();
      const wrote = await quiet(() => setup.setupCredentials(dotenvFile, ask));
      assert.equal(wrote, true);
      assert.equal(fs.readFileSync(dotenvFile, 'utf8'), 'CAPTURE_USER=alice\nCAPTURE_PASS=s3cret\n');
    });

    await test('setupCredentials keeps existing .env on a no answer', async () => {
      const before = fs.readFileSync(dotenvFile, 'utf8');
      const answers = ['n'];
      const ask = async () => answers.shift();
      const wrote = await quiet(() => setup.setupCredentials(dotenvFile, ask));
      assert.equal(wrote, false);
      assert.equal(fs.readFileSync(dotenvFile, 'utf8'), before);
    });

    await test('setupCredentials overwrites .env on a yes answer', async () => {
      const answers = ['y', 'bob', 'newpass'];
      const ask = async () => answers.shift();
      const wrote = await quiet(() => setup.setupCredentials(dotenvFile, ask));
      assert.equal(wrote, true);
      assert.equal(fs.readFileSync(dotenvFile, 'utf8'), 'CAPTURE_USER=bob\nCAPTURE_PASS=newpass\n');
    });

    const envConfigFile = path.join(tmp, 'env-config.json');
    fs.writeFileSync(envConfigFile, JSON.stringify({
      $comment: 'keep me',
      environments: { existing: { url: 'https://old.example.com' } },
      capture: { crop: { left: 7 } },
    }, null, 2));

    await test('addEnvironment rejects a bad URL and leaves the file unchanged', async () => {
      const before = fs.readFileSync(envConfigFile, 'utf8');
      const answers = ['qa', 'ftp://bad.example.com'];
      const ask = async () => answers.shift();
      await assert.rejects(quiet(() => setup.addEnvironment(envConfigFile, ask)), /must start with http/);
      assert.equal(fs.readFileSync(envConfigFile, 'utf8'), before);
    });

    await test('addEnvironment adds a host, preserves comments, and does not touch other config', async () => {
      const answers = ['qa', 'https://qa.example.com', 'QA host'];
      const ask = async () => answers.shift();
      const added = await quiet(() => setup.addEnvironment(envConfigFile, ask));
      assert.equal(added, true);
      const cfg = JSON.parse(fs.readFileSync(envConfigFile, 'utf8'));
      assert.equal(cfg.$comment, 'keep me');
      assert.deepEqual(cfg.capture, { crop: { left: 7 } });
      assert.deepEqual(cfg.environments.qa, { url: 'https://qa.example.com', description: 'QA host' });
      assert.deepEqual(cfg.environments.existing, { url: 'https://old.example.com' });
    });

    await test('addEnvironment declines overwrite and accepts an explicit overwrite', async () => {
      const noAnswers = ['qa', 'https://other.example.com', '', 'n'];
      const noAsk = async () => noAnswers.shift();
      const declined = await quiet(() => setup.addEnvironment(envConfigFile, noAsk));
      assert.equal(declined, false);
      let cfg = JSON.parse(fs.readFileSync(envConfigFile, 'utf8'));
      assert.equal(cfg.environments.qa.url, 'https://qa.example.com');

      const yesAnswers = ['qa', 'https://new.example.com', '', 'y'];
      const yesAsk = async () => yesAnswers.shift();
      const overwritten = await quiet(() => setup.addEnvironment(envConfigFile, yesAsk));
      assert.equal(overwritten, true);
      cfg = JSON.parse(fs.readFileSync(envConfigFile, 'utf8'));
      assert.deepEqual(cfg.environments.qa, { url: 'https://new.example.com' });
    });

    await test('addEnvironment rejects empty names and a missing config file', async () => {
      const emptyAsk = async () => '   ';
      await assert.rejects(quiet(() => setup.addEnvironment(envConfigFile, emptyAsk)), /short name/);
      await assert.rejects(
        quiet(() => setup.addEnvironment(path.join(tmp, 'missing.json'), async () => 'x')),
        /config file not found/,
      );
    });

    // ---------------------------------------------------------------- sessions
    await test('stateFile keys the state file by host and supports a custom directory', () => {
      const dir = path.join(tmp, 'auth');
      assert.equal(session.stateFile('https://staging.example.com/app', dir),
        path.join(dir, 'staging_example_com.json'));
      assert.equal(session.stateFile('https://my-app.example.com/'), path.join(session.AUTH_DIR, 'my_app_example_com.json'));
    });

    await test('isAuthenticated rejects the login path and reads the SmartClient loaded flag', async () => {
      const loginPage = { url: () => 'https://example.com/cas/login', evaluate: async () => true };
      assert.equal(await session.isAuthenticated(loginPage), false);
      const appPage = { url: () => 'https://example.com/app/index.html', evaluate: async () => true };
      assert.equal(await session.isAuthenticated(appPage), true);
      const unloaded = { url: () => 'https://example.com/app/index.html', evaluate: async () => false };
      assert.equal(await session.isAuthenticated(unloaded), false);
      const throwing = { url: () => 'https://example.com/app/index.html', evaluate: async () => { throw new Error('gone'); } };
      assert.equal(await session.isAuthenticated(throwing), false);
    });

    await test('getAuthedPage reuses a saved state when the page is authenticated', async () => {
      const authDir = path.join(tmp, 'auth-reuse');
      fs.mkdirSync(authDir, { recursive: true });
      const baseUrl = 'https://app.example.com';
      const file = session.stateFile(baseUrl, authDir);
      fs.writeFileSync(file, JSON.stringify({ cookies: [], origins: [] }));
      const page = {
        url: () => 'https://app.example.com/app/index.html',
        evaluate: async () => true,
        waitForTimeout: async () => {},
        goto: async () => {},
      };
      let closed = 0;
      let seenOpts = null;
      const context = { newPage: async () => page, close: async () => { closed += 1; } };
      const browser = { newContext: async (opts) => { seenOpts = opts; return context; } };
      const result = await session.getAuthedPage(browser, baseUrl, null, { authDir });
      assert.equal(result.reused, true);
      assert.equal(result.context, context);
      assert.equal(closed, 0);
      assert.equal(seenOpts.storageState, file);
    });

    await test('getAuthedPage re-primes when saved state is stale', async () => {
      const authDir = path.join(tmp, 'auth-stale');
      fs.mkdirSync(authDir, { recursive: true });
      const baseUrl = 'https://stale.example.com';
      const file = session.stateFile(baseUrl, authDir);
      fs.writeFileSync(file, JSON.stringify({ cookies: [], origins: [] }));
      let closed = 0;
      let stored = null;
      const stalePage = {
        url: () => 'https://stale.example.com/cas/login',
        evaluate: async () => true,
        waitForTimeout: async () => {},
        goto: async () => {},
      };
      const staleContext = { newPage: async () => stalePage, close: async () => { closed += 1; } };
      const freshPage = {
        url: () => 'https://stale.example.com/app/index.html',
        evaluate: async () => true,
        waitForTimeout: async () => {},
        goto: async () => {},
        waitForSelector: async () => {},
        fill: async () => {},
        waitForURL: async () => {},
        click: async () => {},
        waitForLoadState: async () => {},
        waitForFunction: async () => {},
      };
      const freshContext = {
        newPage: async () => freshPage,
        close: async () => { closed += 1; },
        storageState: async (opts) => { stored = opts.path; fs.writeFileSync(opts.path, '{}'); },
      };
      let n = 0;
      const browser = { newContext: async () => { n += 1; return n === 1 ? staleContext : freshContext; } };
      const result = await session.getAuthedPage(browser, baseUrl, { user: 'u', pass: 'p' }, { authDir });
      assert.equal(result.reused, false);
      assert.equal(result.context, freshContext);
      assert.equal(closed, 1);
      assert.equal(stored, file);
    });

    await test('primeSession logs in once and writes the state file', async () => {
      const authDir = path.join(tmp, 'auth-prime');
      const baseUrl = 'https://prime.example.com';
      let stored = null;
      let closed = 0;
      const page = {
        url: () => 'https://prime.example.com/app/index.html',
        evaluate: async () => true,
        waitForTimeout: async () => {},
        goto: async () => {},
        waitForSelector: async () => {},
        fill: async () => {},
        waitForURL: async () => {},
        click: async () => {},
        waitForLoadState: async () => {},
        waitForFunction: async () => {},
      };
      const context = {
        newPage: async () => page,
        close: async () => { closed += 1; },
        storageState: async (opts) => { stored = opts.path; fs.writeFileSync(opts.path, '{}'); },
      };
      const browser = { newContext: async () => context };
      const file = await session.primeSession(browser, baseUrl, { user: 'u', pass: 'p' }, { authDir });
      assert.equal(file, session.stateFile(baseUrl, authDir));
      assert.equal(stored, file);
      assert.equal(closed, 1);
      assert.equal(fs.existsSync(file), true);
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log('');
  console.log(`${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
