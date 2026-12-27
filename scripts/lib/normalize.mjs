// Deterministic fixes for flisk-import output that the published service schema rejects.
// Services are never added or removed.

import { isSecretValue } from './validate.mjs';

// A bring-your-own port is the port the container itself listens on, so it is never moved: nothing would answer on another one.
const PORT_RANGES = { frontend: [3000, 3999], backend: [4000, 5999] };
const ANY_RANGE = [3000, 9999];
const HOST_KEY = /(HOST|HOSTS|ADDR|ADDRESS|SERVER|SERVERS|ENDPOINT|URL|URI)$/i;

const slug = (value) => String(value).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');

function serviceName(value, taken) {
  let base = slug(value);
  if (!/^[a-z]/.test(base)) base = base ? `svc-${base}` : 'svc';
  if (base.length < 2) base = `${base}-svc`;
  base = base.slice(0, 64).replace(/-+$/, '');
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base.slice(0, 60)}-${n}`;
  return name;
}

/** Rewrites host references to renamed services: HOST=db, db:5432, postgres://u@db/x. */
function renameHost(key, value, renames) {
  if (typeof value !== 'string') return value;
  let next = value;
  for (const [from, to] of renames) {
    const name = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (next === from) {
      if (HOST_KEY.test(key)) next = to;
      continue;
    }
    next = next
      .replace(new RegExp(`(//(?:[^/\\s@]*@)?)${name}(?=[:/?]|$)`, 'g'), `$1${to}`)
      .replace(new RegExp(`(^|,)${name}(?=:\\d)`, 'g'), `$1${to}`);
  }
  return next;
}

/** Takes the service documents of one app and returns fixed copies in the same order. */
export function normalizeServices(docs) {
  const services = structuredClone(docs);

  // Names that are already valid keep them, so a rename never takes another service's name.
  const taken = new Set();
  const names = services.map(({ appName }) => {
    if (typeof appName !== 'string' || serviceName(appName, taken) !== appName) return null;
    taken.add(appName);
    return appName;
  });
  const renames = new Map();
  services.forEach((doc, i) => {
    if (typeof doc.appName !== 'string' || names[i]) return;
    const name = serviceName(doc.appName, taken);
    taken.add(name);
    renames.set(doc.appName, name);
    doc.appName = name;
  });

  const reference = (value) => renames.get(value) ?? slug(value);

  for (const doc of services) {
    if (typeof doc.stack === 'string') doc.stack = slug(doc.stack);

    if (typeof doc.sidecarOf === 'string') doc.sidecarOf = reference(doc.sidecarOf);

    if (doc.dependsOn && typeof doc.dependsOn === 'object') {
      const list = Array.isArray(doc.dependsOn) ? doc.dependsOn : Object.keys(doc.dependsOn);
      const seen = new Set();
      doc.dependsOn = list.map((dep) => {
        if (typeof dep === 'string') return reference(dep);
        return typeof dep?.name === 'string' ? { ...dep, name: reference(dep.name) } : dep;
      }).filter((dep) => {
        const name = dep?.name ?? dep;
        return !seen.has(name) && seen.add(name);
      });
    }

    // flisk-import writes environment values to `params` or `env`.
    for (const block of [doc.params, doc.env]) {
      for (const [key, value] of Object.entries(block ?? {})) {
        block[key] = renameHost(key, value, renames);
      }
    }

    // The registry names secrets and never holds their values, not even a project's example password.
    const named = Object.keys(doc.env ?? {}).filter((key) => /^[A-Z_][A-Z0-9_]*$/.test(key) && isSecretValue(key, doc.env[key]));
    for (const key of named) delete doc.env[key];
    if (named.length > 0) {
      if (Object.keys(doc.env).length === 0) delete doc.env;
      doc.secrets = { ...doc.secrets, required: [...new Set([...(doc.secrets?.required ?? []), ...named])] };
    }

    if (doc.secrets) {
      const { required = [], ...rest } = doc.secrets;
      if (required.length || Object.values(rest).some((value) => Object.keys(value ?? {}).length > 0)) doc.secrets = { required, ...rest };
      else delete doc.secrets;
    }
  }

  // Ports already valid and unique stay. Anything that is not a TCP port is left for validation to reject.
  const used = new Set();
  const moved = [];
  for (const doc of services) {
    if (!Number.isInteger(doc.port) || doc.port < 1 || doc.port > 65535) continue;
    if ((doc.appType ?? doc.type) === 'bring-your-own') continue;
    const [min, max] = PORT_RANGES[doc.appType ?? doc.type] ?? ANY_RANGE;
    if (doc.port >= min && doc.port <= max && !used.has(doc.port)) used.add(doc.port);
    else moved.push({ doc, min, max });
  }
  for (const { doc, min, max } of moved) {
    let port = min;
    while (port <= max && used.has(port)) port++;
    if (port > max) continue;
    doc.port = port;
    used.add(port);
  }

  return services;
}
