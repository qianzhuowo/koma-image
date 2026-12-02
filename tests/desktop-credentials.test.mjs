import test from 'node:test';
import assert from 'node:assert/strict';
import { createVault } from '../src/services/vault.ts';
import { createKeychainStore } from '../src/desktop/credentials.ts';

const memory = () => {
  const map = new Map();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, String(v)), removeItem: (k) => void map.delete(k) };
};
const write = (fn) => fn();

test('remembered keys are published only after the keychain vault confirmed the write', async () => {
  const calls = [];
  const invoke = async (command, args) => { calls.push([command, args]); };
  const vault = createVault({ local: createKeychainStore(invoke, null), session: memory(), write });
  await vault.setKey('key-a', ' secret-a ', true);
  assert.equal(vault.key('key-a'), 'secret-a');
  assert.equal(vault.remembered('key-a'), true);
  assert.equal(calls[0][0], 'vault_write');
  assert.deepEqual(JSON.parse(calls[0][1].text).keys, { 'key-a': 'secret-a' });
  vault.dispose();
});

test('a failed keychain write rejects and leaves the previous credentials in place', async () => {
  let fail = false;
  const invoke = async () => { if (fail) throw new Error('keychain unavailable'); };
  const vault = createVault({ local: createKeychainStore(invoke, null), session: memory(), write });
  await vault.setKey('key-a', 'old', true);
  fail = true;
  await assert.rejects(vault.setKey('key-a', 'new', true), /keychain unavailable/);
  assert.equal(vault.key('key-a'), 'old');
  await assert.rejects(vault.removeKey('key-a'), /keychain unavailable/);
  assert.equal(vault.key('key-a'), 'old');
  vault.dispose();
});

test('the keychain store starts from the loaded record and holds credentials only', async () => {
  const record = JSON.stringify({ version: 1, epoch: 'e', keys: { 'key-b': 'kept' } });
  const store = createKeychainStore(async () => {}, record);
  const vault = createVault({ local: store, session: memory(), write });
  assert.equal(vault.key('key-b'), 'kept');
  assert.throws(() => store.getItem('koma.prefs.v1') ?? (() => { throw new Error('null'); })(), /null/);
  await assert.rejects(store.setItem('koma.prefs.v1', '{}'), /仅保存 Key/);
  vault.dispose();
});
