import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AccountStore } from '../src/accounts/store.js';

test('startup disables all relays once and preserves later operator choices', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new AccountStore(dir);
  const route = {id:'sub', name:'sub', guildId:'guild', webhook:'', voiceWebhook:'', channels:['a'], excludedChannels:[], enabled:true};
  const account = {...route, id:'main', token:'test', voiceGuilds:[], ignoreBots:true};
  store.save([{...account, subRelays:[route]}, {...account, id:'second'}]);
  assert.equal(store.resetRelaysOnce(), true);
  const next = new AccountStore(dir);
  assert.deepEqual(next.load(), [
    {...account, enabled:false, subRelays:[{...route, enabled:false}]},
    {...account, id:'second', enabled:false}
  ]);
  next.save([account]);
  assert.equal(new AccountStore(dir).resetRelaysOnce(), false);
  assert.deepEqual(next.load(), [account]);
});
