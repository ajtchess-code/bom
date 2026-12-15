import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { clientIp, DashboardServer } from '../src/dashboard/server.js';
import type { AccountManager } from '../src/accounts/manager.js';
import { RelayDatabase } from '../src/database/database.js';
import { RelayService } from '../src/relay/relayService.js';
import { Logger } from '../src/logging/logger.js';
import type { AppConfig } from '../src/config/env.js';
import { ManagedWebhook } from '../src/webhooks/webhookClient.js';
import type { AttachmentService } from '../src/relay/attachments.js';

function fakeReq(remoteAddress: string, headers: Record<string, string> = {}): IncomingMessage {
  return { socket: { remoteAddress }, headers } as unknown as IncomingMessage;
}

test('clientIp ignores spoofed headers unless trustProxy is enabled on loopback, and reads rightmost XFF', () => {
  const spoofed = fakeReq('127.0.0.1', { 'cf-connecting-ip': '203.0.113.50', 'x-forwarded-for': '198.51.100.1, 198.51.100.2' });
  assert.equal(clientIp(spoofed, false), '127.0.0.1');
  assert.equal(clientIp(spoofed, true), '203.0.113.50');

  const xffOnly = fakeReq('127.0.0.1', { 'x-forwarded-for': '198.51.100.99, 192.0.2.44' });
  assert.equal(clientIp(xffOnly, true), '192.0.2.44');

  const external = fakeReq('192.0.2.10', { 'cf-connecting-ip': '203.0.113.50', 'x-forwarded-for': '198.51.100.99' });
  assert.equal(clientIp(external, true), '192.0.2.10');
});

test('DashboardServer evicts old login attempts via LRU without locking out legitimate users', async () => {
  const server = new DashboardServer({ list: () => [] } as unknown as AccountManager, 'secret-password-long-enough', false, path.resolve('src/dashboard/index.html'), undefined, true);
  const attemptsMap = (server as any).attempts as Map<string, { count: number; until: number }>;
  const now = Date.now();
  for (let i = 0; i < 10_005; i++) {
    attemptsMap.set(`198.51.100.${i}`, { count: 10, until: now + 60_000 });
  }
  await server.start('127.0.0.1', 0);
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  try {
    const res = await fetch(base + '/api/login', {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.77' },
      body: JSON.stringify({ password: 'secret-password-long-enough' }),
    });
    assert.equal(res.status, 200);
    assert.ok(attemptsMap.size <= 10_000);
  } finally {
    await server.stop();
  }
});

test('RelayService deletionMode=mark clears delete record even when webhook returns 10008 Unknown Message', async (t: TestContext) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'relay-mark-'));
  const db = new RelayDatabase(path.join(dir, 'test.sqlite'));
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  db.replaceRelayParts('src-1', 'chan-1', 'guild-1', ['dest-1']);

  const config: AppConfig = {
    discordToken: '',
    relayWebhookUrl: '',
    voiceWebhookUrl: null,
    relayGuildIds: new Set(['guild-1']),
    relayChannelIds: new Set(['chan-1']),
    excludedChannelIds: new Set(),
    voiceGuildIds: new Set(),
    ignoreBots: false,
    voiceDebounceMs: 10,
    mappingRetentionDays: 90,
    maxAttachmentBytes: 1000,
    policy: { deletionMode: 'mark' } as any,
  };
  const webhook = {
    send: async () => ({ id: 'dest-1' }),
    edit: async () => { throw { code: 10008, message: 'Unknown Message' }; },
    delete: async () => {},
  };
  const relay = new RelayService(config, db, webhook as unknown as ManagedWebhook, { download: async () => ({ files: [], fallbackUrls: [] }) } as unknown as AttachmentService, new Logger('error'));
  await relay.delete('src-1');
  assert.deepEqual(db.pendingDeletes(), []);
  assert.equal(db.getSetting('deleted:src-1'), '1');
});

test('RelayDatabase cleanup removes orphaned per-message settings while retaining active records', (t: TestContext) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'relay-cleanup-'));
  const db = new RelayDatabase(path.join(dir, 'test.sqlite'));
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

  db.replaceRelayParts('live-msg', 'c1', 'g1', ['d1']);
  db.setSetting('relay-identity:live-msg', '{"username":"Captain"}');
  db.setSetting('relay-identity:orphan-msg', '{"username":"Old"}');
  db.setSetting('relay-author-style:orphan-msg', 'author-v2');
  db.setSetting('relay-retired:orphan-msg', '["d9"]');
  db.setSetting('burst-for:orphan-msg', 'b1');
  db.setSetting('burst:orphan-msg', '[]');
  db.setSetting('deleted:old-deleted', '1');
  db.setSetting('delete:pending-msg', 'pending');

  db.cleanup(30);

  assert.equal(db.getSetting('relay-identity:live-msg'), '{"username":"Captain"}');
  assert.equal(db.getSetting('delete:pending-msg'), 'pending');
  assert.equal(db.getSetting('relay-identity:orphan-msg'), null);
  assert.equal(db.getSetting('relay-author-style:orphan-msg'), null);
  assert.equal(db.getSetting('relay-retired:orphan-msg'), null);
  assert.equal(db.getSetting('burst-for:orphan-msg'), null);
  assert.equal(db.getSetting('burst:orphan-msg'), null);
  assert.equal(db.getSetting('deleted:old-deleted'), null);
});

test('ManagedWebhook allows any non-source Discord server while still blocking monitored source servers', async () => {
  const originalFetch = globalThis.fetch;
  let webhookGuild = 'any-external-server-123';
  try {
    globalThis.fetch = async () => Response.json({ guild_id: webhookGuild, channel_id: 'dest-chan-1' });
    const hook = new ManagedWebhook(
      'https://discord.com/api/webhooks/123456789012345678/' + 'x'.repeat(68),
      new Logger('error'),
      'voice',
      { blockedGuildIds: new Set(['source-server-999']) },
    );
    (hook as any).client = { send: async () => ({ id: 'msg-1' }), destroy() {} };

    const sent = await hook.send({ content: 'hello voice' });
    assert.equal(sent.id, 'msg-1');

    webhookGuild = 'source-server-999';
    await assert.rejects(hook.send({ content: 'blocked back-relay' }), /monitored source server/i);
    hook.destroy();
  } finally {
    globalThis.fetch = originalFetch;
  }
});
