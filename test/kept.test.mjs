import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// Where Kept reads a database password is a setting with a default, never a fixed value.
for (const service of ['bootstrap', 'kept', 'migrate']) {
  test(`kept/${service}: a password file is a setting with a default`, async () => {
    const file = new URL(`../apps/ke/keptinventory/kept/services/${service}/service.json`, import.meta.url);
    const { env } = JSON.parse(await readFile(file, 'utf8'));
    const paths = Object.entries(env).filter(([key]) => key.endsWith('_PASSWORD_FILE'));
    assert.ok(paths.length > 0);
    for (const [key, value] of paths) {
      assert.ok(value.startsWith(`\${${key}:-/`), `${key} has a fixed value`);
    }
  });
}
