import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeServices } from '../scripts/lib/normalize.mjs';

const service = (extra) => ({ appName: 'api', stack: 'shop', appType: 'bring-your-own', port: 4000, ...extra });

test('ports move into the range of their type, uniquely, and valid ports stay', () => {
  const out = normalizeServices([
    service({ appName: 'one', port: 80 }),
    service({ appName: 'two' }),
    service({ appName: 'three' }),
    service({ appName: 'web', appType: 'frontend', port: 8080 }),
  ]);
  assert.deepEqual(out.map((doc) => doc.port), [4001, 4000, 4002, 3000]);
});

test('a value that is not a TCP port is left for validation to reject', () => {
  assert.equal(normalizeServices([service({ port: 0 })])[0].port, 0);
});

test('short and uppercase names are renamed with their references', () => {
  const [db, nc, api] = normalizeServices([
    service({ appName: 'db' }),
    service({ appName: 'NC', port: 4001 }),
    service({
      stack: 'Shop',
      port: 4002,
      dependsOn: [{ name: 'db', condition: 'service_healthy' }, 'NC', 'db'],
      params: { DB_HOST: 'db', DB_NAME: 'db', DATABASE_URL: 'postgres://u@db:5432/db', PEERS: 'db:1,nc:2' },
    }),
  ]);
  assert.equal(db.appName, 'db-svc');
  assert.equal(nc.appName, 'nc-svc');
  assert.equal(api.stack, 'shop');
  assert.deepEqual(api.dependsOn, ['db-svc', 'nc-svc']);
  assert.deepEqual(api.params, {
    DB_HOST: 'db-svc', DB_NAME: 'db', DATABASE_URL: 'postgres://u@db-svc:5432/db', PEERS: 'db-svc:1,nc:2',
  });
});

test('host references in env are renamed too', () => {
  const [, api] = normalizeServices([service({ appName: 'db' }), service({ port: 4001, env: { PG_HOST: 'db' } })]);
  assert.deepEqual(api.env, { PG_HOST: 'db-svc' });
});

test('a rename does not take an existing name and no service is dropped', () => {
  const out = normalizeServices([service({ appName: 'db' }), service({ appName: 'db-svc' })]);
  assert.deepEqual(out.map((doc) => doc.appName), ['db-svc-2', 'db-svc']);
});

test('secrets gets required, or is dropped when empty', () => {
  const [a, b] = normalizeServices([
    service({ secrets: { optional: ['TOKEN'] } }),
    service({ appName: 'two', secrets: {} }),
  ]);
  assert.deepEqual(a.secrets, { required: [], optional: ['TOKEN'] });
  assert.equal('secrets' in b, false);
});

test('the input is not changed', () => {
  const input = [service({ appName: 'db', port: 80 })];
  normalizeServices(input);
  assert.deepEqual(input, [service({ appName: 'db', port: 80 })]);
});
