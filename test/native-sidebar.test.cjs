'use strict';

// Run the installed ui-sidebar client factory and its real pin actions without
// starting a Web server or rendering React. The registry fixture projects the
// register input to the StoredEntry contract exposed by DSH 0.2.2-rc.5.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const installDir = process.argv[2];
if (!installDir) throw new Error('Usage: node test/native-sidebar.test.cjs <DSH installation directory>');
const sidebarId = '@deepseek-ai/dsh-client-ui-sidebar';
const addonId = 'dsh-sidebar-pin-memory';
const nativeFile = path.join(installDir, 'node_modules', sidebarId, 'lib/client.js');
const addonFile = path.resolve(__dirname, '..', 'client.js');
const key = `${addonId}:v1`;
const ids = ['dsh-market', 'schedules', 'research-market.catalog'];
const equal = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));

function createSnapshotStore(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    getSnapshot: () => value,
    set(next) { value = next; for (const listener of listeners) listener(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}

function makeHost() {
  const entries = new Map();
  const listeners = new Map();
  const notify = name => { for (const listener of listeners.get(name) ?? []) listener(); };
  const slots = {
    spec(name) { return name === 'sidebar' ? { kind: 'single', scope: 'root' } : undefined; },
    inject(_name, install) {
      const result = install();
      if (result?.[Symbol.iterator]) Array.from(result);
    },
    registerFactory() {},
    register({ name, locale, store, children, inject, id, key, label, order, priority }, component) {
      const entry = { options: { id, key, label, order, priority }, locale, store, children, inject, component };
      entries.set(name, [...slots.entries(name), entry]);
      notify(name);
    },
    entries(name) { return entries.get(name) ?? []; },
    entriesOfSlot(name) { return slots.entries(name); },
    subscribe(name, listener) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(listener);
      return () => listeners.get(name).delete(listener);
    },
  };
  return { slots, get() {}, effect: fn => fn(), shortcuts: {}, locale: { register() {}, subscribe() {} } };
}

const state = new Map();
const factoryRequires = {
  '@deepseek-ai/dsh-client-store': { createSnapshotStore },
  '@deepseek-ai/dsh-client-ui-slots': { resolveSlotLabel: label => label },
  '@deepseek-ai/dsh-client-ui-primitives': {},
  'react/jsx-runtime': {},
  react: {},
};

function boot({ withAddon }) {
  const modules = new Map();
  const window = {
    __ModuleLoader__: { load: ({ id, factory }) => modules.set(id, factory) },
    localStorage: { getItem: k => state.get(k) ?? null, setItem: (k, v) => state.set(k, v) },
    addEventListener() {},
    removeEventListener() {},
  };
  const vmContext = vm.createContext({ window, console });
  for (const file of [nativeFile, addonFile]) {
    vm.runInContext(fs.readFileSync(file, 'utf8'), vmContext, { filename: file });
  }
  const resolve = name => {
    assert.ok(Object.hasOwn(factoryRequires, name), `Unexpected external: ${name}`);
    return factoryRequires[name];
  };
  const host = makeHost();
  modules.get(sidebarId)(resolve).apply(host);
  if (withAddon) modules.get(addonId)(resolve).apply(host);
  const face = host.slots.entriesOfSlot('sidebar')[0].inject();
  return { unpinned: () => face.hooks.entryPins.getSnapshot(), setPinned: face.setPinned };
}

const baseline = boot({ withAddon: false });
for (const id of ids) baseline.setPinned(id, false);
equal(baseline.unpinned(), ids);
equal(boot({ withAddon: false }).unpinned(), []);

const first = boot({ withAddon: true });
for (const id of [...ids, 'plugins']) first.setPinned(id, false);
equal(JSON.parse(state.get(key)), ids);

const afterReload = boot({ withAddon: true });
equal(afterReload.unpinned(), ids);
afterReload.setPinned('schedules', true);
equal(boot({ withAddon: true }).unpinned(), ['dsh-market', 'research-market.catalog']);
console.log('PASS: installed DSH sidebar factory → unpin → restore on fresh boot → re-pin → fresh boot');

async function checkMetadata() {
  const appBoot = path.join(installDir, 'node_modules', '@deepseek-ai/dsh-app-boot', 'lib/index.js');
  const { readPluginMeta } = await import(pathToFileURL(appBoot).href);
  const parent = path.resolve(__dirname, '..', 'package.json');
  const meta = readPluginMeta(addonId, pathToFileURL(parent).href);
  assert.equal(meta?.error, undefined);
  assert.equal(meta?.title?.zh, '侧栏固定记忆');
  assert.equal(meta?.title?.en, 'Sidebar pin memory');
  assert.match(meta.icon, /^data:image\/svg\+xml;base64,/);
  console.log('PASS: installed DSH manifest reader resolves localized titles and icon');
}
checkMetadata().catch(error => { console.error(error); process.exitCode = 1; });
