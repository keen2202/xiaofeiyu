import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../cli.mjs';

function collector() {
  return {
    chunks: [],
    write(value) {
      this.chunks.push(String(value));
    },
    text() {
      return this.chunks.join('');
    }
  };
}

test('config validate and --help are non-sensitive and emit JSON', async () => {
  const stdout = collector();
  const stderr = collector();
  const help = await main(['--help'], { stdout, stderr });
  assert.equal(help, 0);
  assert.match(stdout.text(), /dsh-bili-unified CLI/);
  const validateOut = collector();
  const code = await main(
    ['config', 'validate', '--config', fileURLToPath(new URL('../config.example.json', import.meta.url))],
    { stdout: validateOut, stderr: collector() }
  );
  assert.equal(code, 0);
  const parsed = JSON.parse(validateOut.text());
  assert.equal(parsed.valid, true);
  assert.equal(parsed.config.dryRun, true);
});

test('status works in an isolated data dir without network and exits zero', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xfy-cli-'));
  try {
    const stdout = collector();
    const code = await main(['status', '--data-dir', dir], { stdout, stderr: collector() });
    assert.equal(code, 0);
    const parsed = JSON.parse(stdout.text());
    assert.equal(parsed.instance.status, 'active');
    assert.equal(parsed.counts.tasks, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('im status reports the IM component, bindings and delivery counters read-only', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xfy-cli-'));
  try {
    const stdout = collector();
    const code = await main(['im', 'status', '--data-dir', dir], { stdout, stderr: collector() });
    assert.equal(code, 0);
    const parsed = JSON.parse(stdout.text());
    assert.equal(parsed.component.enabled, false);
    assert.equal(parsed.component.transport, 'dsh-im');
    assert.equal(parsed.component.configured, false);
    assert.deepEqual(parsed.bindings, []);
    assert.equal(parsed.inbox.total, 0);
    assert.deepEqual(parsed.inbox.byStatus, {});
    assert.equal(parsed.outbox.total, 0);
    assert.deepEqual(parsed.outbox.recent, []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('im status loads config.json from an explicit --data-dir', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xfy-cli-'));
  try {
    await fs.writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({ im: { transport: 'onebot-v11', onebot: { baseUrl: 'http://127.0.0.1:3000', websocketUrl: 'ws://127.0.0.1:3001' } } }),
      'utf8'
    );
    const stdout = collector();
    const code = await main(['im', 'status', '--data-dir', dir], { stdout, stderr: collector() });
    assert.equal(code, 0);
    const parsed = JSON.parse(stdout.text());
    assert.equal(parsed.component.transport, 'onebot-v11');
    assert.equal(parsed.component.enabled, false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('sensitive CLI actions fail closed without an interactive TTY', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xfy-cli-'));
  try {
    await assert.rejects(
      () => main(['artifact', 'import', '--file', '/tmp/x', '--role', 'script', '--confirm', '--data-dir', dir], {
        stdout: collector(),
        stderr: collector()
      }),
      (error) => error.code === 'TRUST_UNAVAILABLE'
    );
    await assert.rejects(
      () => main(['task', 'cancel', 'task_missing', '--confirm', '--data-dir', dir], {
        stdout: collector(),
        stderr: collector()
      }),
      (error) => error.code === 'TRUST_UNAVAILABLE'
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('help advertises unified command entry and new management commands', async () => {
  const stdout = collector();
  const code = await main(['--help'], { stdout, stderr: collector() });
  assert.equal(code, 0);
  const text = stdout.text();
  for (const fragment of [
    'account resume',
    'publish void',
    'operation cancel',
    'release-hold',
    'preserve',
    '--confirm'
  ]) {
    assert.ok(text.includes(fragment), `help must mention ${fragment}`);
  }
});

test('unknown command is a usage error after runtime initialization', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xfy-cli-'));
  try {
    await assert.rejects(
      () => main(['not-a-command', '--data-dir', dir], { stdout: collector(), stderr: collector() }),
      (error) => error.code === 'CONFIG_INVALID'
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('CLI conversation status/poll, memory status/query, and GET /memory ACL work end-to-end', async () => {
  const { main: cliMain } = await import('../cli.mjs');
  const { createRuntime: mkRuntime, createHttpHandler: mkHttp } = await import('../src/index.js');
  const { makePrincipal: mkPrincipal } = await import('../src/identity.js');
  const fsMod = await import('node:fs/promises');
  const osMod = await import('node:os');
  const pathMod = await import('node:path');

  const dir = await fsMod.mkdtemp(pathMod.join(osMod.tmpdir(), 'xfy-cli-conv-'));
  const collect = () => {
    const out = [];
    return { chunks: out, write: (s) => out.push(String(s)), text: () => out.join(''), json: () => JSON.parse(out.join('')) };
  };
  try {
    await fsMod.writeFile(
      pathMod.join(dir, 'config.json'),
      JSON.stringify({ memory: { enabled: true } }, null, 2)
    );
    const runtime = await mkRuntime({ dataDir: dir });
    await runtime.start();
    try {
      const state = await runtime.store.getSnapshot();
      const wsId = state.workspaceId;
      const noReadUser = mkPrincipal({
        id: 'user_no_mem',
        kind: 'human',
        role: 'user',
        sourceKind: 'host_human_challenge',
        scopes: ['task.read.own'],
        workspaceId: wsId
      });
      await runtime.store.transaction(async (draft) => {
        draft.principals[noReadUser.id] = noReadUser;
      });
      const http = mkHttp(runtime);
      const denied = await http({
        method: 'GET',
        url: '/dsh-bili-unified/api/memory',
        headers: { 'x-dsh-trusted': '1' },
        trustedContext: { trusted: true, principal: noReadUser }
      });
      assert.equal(denied.status, 403);
      assert.equal(denied.body.code, 'FORBIDDEN');

      const owner = await runtime.store.transaction(async (draft, tx) => runtime.identity.ensureLocalOwner(tx));
      const allowed = await http({
        method: 'GET',
        url: '/dsh-bili-unified/api/memory',
        query: { scope: `workspace/${wsId}` },
        headers: { 'x-dsh-trusted': '1' },
        trustedContext: { trusted: true, principal: owner }
      });
      assert.equal(allowed.status, 200);
      assert.equal(allowed.body.accepted, true);
      assert.equal(allowed.body.query.enabled, true);

      // CommandService memory.query enforces allow-list: non-owner cannot read private/unverified workspace memory or disable auditDenied
      const memReader = mkPrincipal({
        id: 'user_mem_reader',
        kind: 'human',
        role: 'user',
        sourceKind: 'host_human_challenge',
        scopes: ['memory.read.own'],
        workspaceId: wsId
      });
      await runtime.store.transaction(async (draft) => {
        draft.principals[memReader.id] = memReader;
      });
      await runtime.memory.add(
        {
          kind: 'experience',
          scope: `workspace/${wsId}`,
          privacy: 'public',
          payload: { draftLesson: 'unverified-ws' },
          provenance: { sourceType: 'experience_derivation', refs: {} },
          confidence: 0.9
        },
        owner
      );
      const queryViaCmd = await runtime.commandService.execute(
        {
          schemaVersion: 1,
          requestId: 'req-cmd-mem-query-hardening',
          action: 'memory.query',
          input: { scopes: [`workspace/${wsId}`], allowPrivate: true, includeUnverified: true, auditDenied: false },
          mode: 'dry'
        },
        memReader,
        { trusted: true, sourceKind: 'http' }
      );
      assert.equal(queryViaCmd.result.entries.length, 0);
      assert.equal(queryViaCmd.result.excludedCounts.unverified, 1);

      await assert.rejects(
        () =>
          runtime.commandService.execute(
            {
              schemaVersion: 1,
              requestId: 'req-cmd-mem-audit-forced',
              action: 'memory.query',
              input: { scopes: [`principal/${owner.id}`], auditDenied: false },
              mode: 'dry'
            },
            memReader,
            { trusted: true, sourceKind: 'http' }
          ),
        (err) => err.code === 'FORBIDDEN'
      );
      assert.equal((await runtime.memory.status()).crossScopeDenied, 1);
    } finally {
      await runtime.stop();
    }

    const convOut = collect();
    assert.equal(await cliMain(['conversation', 'status', '--data-dir', dir], { stdout: convOut, stderr: collect() }), 0);
    assert.equal(convOut.json().enabled, false);

    // Enable conversation & memory in config.json for poll --dry and query CLI tests
    await fsMod.writeFile(
      pathMod.join(dir, 'config.json'),
      JSON.stringify(
        {
          memory: { enabled: true },
          conversation: { enabled: true, bilibili: { enabled: true } }
        },
        null,
        2
      )
    );

    await assert.rejects(
      () => cliMain(['conversation', 'poll', '--dry', '--data-dir', dir], { stdout: collect(), stderr: collect() }),
      (err) => err.code === 'IDENTITY_UNVERIFIED'
    );

    const memOut = collect();
    assert.equal(await cliMain(['memory', 'status', '--data-dir', dir], { stdout: memOut, stderr: collect() }), 0);
    assert.equal(memOut.json().enabled, true);
    assert.equal(memOut.json().totalEntries, 1);

    const queryOut = collect();
    assert.equal(await cliMain(['memory', 'query', '--data-dir', dir], { stdout: queryOut, stderr: collect() }), 0);
    assert.equal(queryOut.json().result.enabled, true);
  } finally {
    await fsMod.rm(dir, { recursive: true, force: true });
  }
});
