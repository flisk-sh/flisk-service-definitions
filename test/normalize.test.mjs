import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeServices } from '../scripts/lib/normalize.mjs';

const service = (extra) => ({ appName: 'api', stack: 'shop', appType: 'bring-your-own', port: 4000, ...extra });

test('ports move into the range of their type, uniquely, and valid ports stay', () => {
  const out = normalizeServices([
    service({ appName: 'one', appType: 'backend', port: 80 }),
    service({ appName: 'two', appType: 'backend' }),
    service({ appName: 'three', appType: 'backend' }),
    service({ appName: 'web', appType: 'frontend', port: 8080 }),
  ]);
  assert.deepEqual(out.map((doc) => doc.port), [4001, 4000, 4002, 3000]);
});

test('a bring-your-own port stays, because the container listens on it', () => {
  const out = normalizeServices([service({ appName: 'one', port: 5432 }), service({ appName: 'two', port: 5432 }), service({ appName: 'web', port: 80 })]);
  assert.deepEqual(out.map((doc) => doc.port), [5432, 5432, 80]);
});

test('a value that is not a TCP port is left for validation to reject', () => {
  assert.equal(normalizeServices([service({ port: 0 })])[0].port, 0);
});

test('short and uppercase names are renamed with their references', () => {
  const [db, nc, api] = normalizeServices([
    service({ appName: 'd' }),
    service({ appName: 'NC', port: 4001 }),
    service({
      stack: 'Shop',
      port: 4002,
      dependsOn: [{ name: 'd', condition: 'service_healthy' }, 'NC', 'd'],
      params: { DB_HOST: 'd', DB_NAME: 'd', DATABASE_URL: 'postgres://u@d:5432/db', PEERS: 'd:1,nc:2' },
    }),
  ]);
  assert.equal(db.appName, 'd-svc');
  assert.equal(nc.appName, 'nc');
  assert.equal(api.stack, 'shop');
  assert.deepEqual(api.dependsOn, [{ name: 'd-svc', condition: 'service_healthy' }, 'nc']);
  assert.deepEqual(api.params, {
    DB_HOST: 'd-svc', DB_NAME: 'd', DATABASE_URL: 'postgres://u@d-svc:5432/db', PEERS: 'd-svc:1,nc:2',
  });
});

test('host references in env are renamed too', () => {
  const [, api] = normalizeServices([service({ appName: 'd' }), service({ port: 4001, env: { PG_HOST: 'd' } })]);
  assert.deepEqual(api.env, { PG_HOST: 'd-svc' });
});

test('a rename does not take an existing name and no service is dropped', () => {
  const out = normalizeServices([service({ appName: 'd' }), service({ appName: 'd-svc' })]);
  assert.deepEqual(out.map((doc) => doc.appName), ['d-svc-2', 'd-svc']);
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
  const input = [service({ appName: 'd', port: 80 })];
  normalizeServices(input);
  assert.deepEqual(input, [service({ appName: 'd', port: 80 })]);
});

test('a written-out password becomes a named secret; a reference, a file and a switch stay', () => {
  const env = { POSTGRES_PASSWORD: 'postgres', DB_PASSWORD: '${DB_PASSWORD:-x}', DB_PASSWORD_FILE: '/run/secrets/db', RANDOM_PASSWORD: 'true', MAX_TOKENS: '10' };
  const [out] = normalizeServices([service({ env, secrets: { optional: ['A'] } })]);
  assert.deepEqual(out.secrets, { required: ['POSTGRES_PASSWORD'], optional: ['A'] });
  const { POSTGRES_PASSWORD, ...rest } = env;
  assert.deepEqual(out.env, rest);
});

test('a secret that is only a file is kept', () => {
  const secrets = { files: [{ name: 'db', source: './password.txt' }] };
  assert.deepEqual(normalizeServices([service({ secrets })])[0].secrets, { required: [], ...secrets });
});

test('a sidecar follows its service when that is renamed', () => {
  assert.equal(normalizeServices([service({ appName: 'v' }), service({ sidecarOf: 'v' })])[1].sidecarOf, 'v-svc');
});
