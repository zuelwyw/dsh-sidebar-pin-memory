'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CLIENT = path.resolve(__dirname, '..', 'client.js');
const source = fs.readFileSync(CLIENT, 'utf8');

let plugin = null;
const loader = {
  load({ id, factory }) {
    assert.equal(id, 'dsh-sidebar-pin-memory');
    const requireStub = () => { throw new Error('client.js must not require any module'); };
    plugin = factory(requireStub);
  },
};
vm.runInNewContext(source, { window: { __ModuleLoader__: loader }, console });
assert.ok(plugin && plugin.__test, 'client bundle must expose the test surface');
const T = plugin.__test;

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    _map: map,
  };
}

function fakeWindow() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    emit(type, event) { for (const fn of listeners.get(type) || []) fn(event); },
    count(type) { return (listeners.get(type) || new Set()).size; },
  };
}

function signal(initial) {
  let value = initial.slice();
  const subs = new Set();
  return {
    getSnapshot: () => value,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    set(next) { value = next.slice(); for (const fn of subs) fn(); },
    push(id) { this.set([...value, id]); },
    remove(id) { this.set(value.filter(x => x !== id)); },
  };
}

// StoredEntry returned by SlotRegistry, not the input to slots.register().
function sidebarEntry(injectFace) {
  return {
    options: {},
    locale: 'sidebar',
    children: { 'sidebar.panellist.actions': { kind: 'list', scope: 'root' } },
    inject: () => injectFace,
  };
}

function ctxFor(sidebarEntries, leadingEntries) {
  const subs = new Map();
  return {
    slots: {
      spec() { return { kind: 'single', scope: 'root' }; },
      entriesOfSlot(key) {
        if (key === 'sidebar') return sidebarEntries;
        return [];
      },
      entries(key) {
        if (key !== 'shell.leading') return this.entriesOfSlot(key);
        return leadingEntries ?? sidebarEntries.map(({ inject }) => ({ locale: 'sidebar', inject }));
      },
      subscribe(key, fn) {
        if (!subs.has(key)) subs.set(key, new Set());
        subs.get(key).add(fn);
        return () => subs.get(key).delete(fn);
      },
    },
    _emit(key = 'sidebar') { for (const fn of subs.get(key) ?? []) fn(); },
  };
}

function nativeFace(unpinnedIds = []) {
  const pins = signal(unpinnedIds);
  const calls = [];
  return {
    setPinned(id, pinned) {
      calls.push([id, pinned]);
      if (pinned) pins.remove(id);
      else pins.push(id);
    },
    hooks: { entryPins: pins },
    _calls: calls,
    _pins: pins,
  };
}

const results = [];
function test(name, fn) { fn(); results.push(name); }

// Values produced inside vm.runInNewContext have a different Array prototype;
// compare their JSON shape instead of their realm identity.
function shape(actual, expected) {
  assert.equal(JSON.stringify(actual), JSON.stringify(expected));
}

test('dedupe drops the fixed plugins id and repeats', () => {
  shape(
    T.dedupe(['schedules', 'plugins', 'schedules', 'dsh-market', '', 'a']),
    ['schedules', 'dsh-market', 'a'],
  );
});

test('readSaved ignores missing and malformed records', () => {
  assert.equal(T.readSaved(memoryStorage()).present, false);
  assert.equal(T.readSaved(memoryStorage({ [T.STORAGE_KEY]: '{oops' })).present, false);
  assert.equal(T.readSaved(memoryStorage({ [T.STORAGE_KEY]: '"schedules"' })).present, false);
  assert.equal(T.readSaved(memoryStorage({ [T.STORAGE_KEY]: '[1,2]' })).present, false);
});

test('readSaved accepts an empty array as a real choice', () => {
  const r = T.readSaved(memoryStorage({ [T.STORAGE_KEY]: '[]' }));
  assert.equal(r.present, true);
  shape(r.ids, []);
});

test('writeSaved normalizes ids before storing', () => {
  const s = memoryStorage();
  T.writeSaved(s, ['plugins', 'schedules', 'schedules']);
  shape(JSON.parse(s.getItem(T.STORAGE_KEY)), ['schedules']);
});

test('isNativeSidebarEntry rejects look-alikes and accepts the real shape', () => {
  const face = nativeFace();
  const good = sidebarEntry(face);
  assert.equal(T.isNativeSidebarEntry(good), true);
  assert.equal(T.isNativeSidebarEntry({ ...good, children: undefined }), false);
  assert.equal(T.isNativeSidebarEntry({ ...good, locale: undefined }), false);
  assert.equal(T.isNativeSidebarEntry({ ...good, store: {} }), false);
  assert.equal(T.isNativeSidebarEntry({ ...good, inject: undefined }), false);
  assert.equal(T.isNativeSidebarEntry({ options: { name: 'sidebar', locale: 'sidebar', children: good.children }, inject: good.inject }), false);
});

test('sharesLeadingInject requires the same inject function when leading is present', () => {
  const face = nativeFace();
  const good = sidebarEntry(face);
  const otherLeading = { locale: 'sidebar', inject: () => ({}) };
  const matching = { locale: 'sidebar', inject: good.inject };
  assert.equal(T.sharesLeadingInject(ctxFor([good], [otherLeading, matching]).slots, good), true);
  assert.equal(T.sharesLeadingInject(ctxFor([good], [otherLeading]).slots, good), false);
  assert.equal(T.sharesLeadingInject(ctxFor([good], []).slots, good), false);
});

test('first boot with no saved record adopts the native empty state', () => {
  const storage = memoryStorage();
  const face = nativeFace([]);
  const ctx = ctxFor([sidebarEntry(face)]);
  const dispose = T.installPinSync(ctx, storage, fakeWindow());
  shape(JSON.parse(storage.getItem(T.STORAGE_KEY)), []);
  shape(face._calls, []);
  dispose();
});

test('restore moves only the saved ids into More on a fresh boot', () => {
  const storage = memoryStorage({
    [T.STORAGE_KEY]: JSON.stringify(['schedules', 'research-market.catalog', 'dsh-market']),
  });
  const face = nativeFace([]); // fresh native boot: everything is pinned
  const ctx = ctxFor([sidebarEntry(face)]);
  const win = fakeWindow();
  const dispose = T.installPinSync(ctx, storage, win);
  shape(face._calls, [
    ['schedules', false],
    ['research-market.catalog', false],
    ['dsh-market', false],
  ]);
  shape(face._pins.getSnapshot(), ['schedules', 'research-market.catalog', 'dsh-market']);
  assert.equal(win.count('storage'), 1);
  dispose();
  assert.equal(win.count('storage'), 0);
});

test('restore clears stale unpins that are no longer saved', () => {
  const storage = memoryStorage({ [T.STORAGE_KEY]: '[]' });
  const face = nativeFace(['schedules', 'old-panel']);
  const ctx = ctxFor([sidebarEntry(face)]);
  const dispose = T.installPinSync(ctx, storage, fakeWindow());
  shape(face._calls, [['schedules', true], ['old-panel', true]]);
  shape(face._pins.getSnapshot(), []);
  dispose();
});

test('native pin and unpin actions are saved, including the final empty array', () => {
  const storage = memoryStorage();
  const face = nativeFace(['schedules']);
  const ctx = ctxFor([sidebarEntry(face)]);
  const dispose = T.installPinSync(ctx, storage, fakeWindow());
  // first boot adopts the existing native state
  shape(JSON.parse(storage.getItem(T.STORAGE_KEY)), ['schedules']);
  face._pins.push('dsh-market');
  shape(JSON.parse(storage.getItem(T.STORAGE_KEY)), ['schedules', 'dsh-market']);
  face._pins.remove('schedules');
  shape(JSON.parse(storage.getItem(T.STORAGE_KEY)), ['dsh-market']);
  face._pins.remove('dsh-market');
  shape(JSON.parse(storage.getItem(T.STORAGE_KEY)), []);
  dispose();
});

test('late leading registration, replacement and unload use only the current native store', () => {
  const storage = memoryStorage({ [T.STORAGE_KEY]: JSON.stringify(['schedules']) });
  const face = nativeFace();
  const replacement = nativeFace();
  const entries = [];
  const leading = [];
  const ctx = ctxFor(entries, leading);
  const win = fakeWindow();
  const dispose = T.installPinSync(ctx, storage, win);
  entries.push(sidebarEntry(face));
  ctx._emit();
  shape(face._calls, []);
  leading.push({ locale: 'sidebar', inject: entries[0].inject });
  ctx._emit('shell.leading');
  ctx._emit();
  shape(face._calls, [['schedules', false]]);
  assert.equal(win.count('storage'), 1);

  entries.pop();
  ctx._emit();
  assert.equal(win.count('storage'), 0);
  face._pins.push('stale');
  shape(JSON.parse(storage.getItem(T.STORAGE_KEY)), ['schedules']);

  entries.push(sidebarEntry(replacement));
  leading[0] = { locale: 'sidebar', inject: entries[0].inject };
  ctx._emit();
  shape(replacement._calls, [['schedules', false]]);
  dispose();
  replacement._pins.remove('schedules');
  ctx._emit();
  assert.equal(win.count('storage'), 0);
  shape(JSON.parse(storage.getItem(T.STORAGE_KEY)), ['schedules']);
});

test('storage events from another tab restore without writing back', () => {
  const storage = memoryStorage();
  const face = nativeFace([]);
  const ctx = ctxFor([sidebarEntry(face)]);
  const win = fakeWindow();
  const dispose = T.installPinSync(ctx, storage, win);
  // first boot adopts empty selection
  shape(face._calls, []);
  storage.setItem(T.STORAGE_KEY, JSON.stringify(['research-market.catalog']));
  win.emit('storage', { key: T.STORAGE_KEY, newValue: storage.getItem(T.STORAGE_KEY) });
  shape(face._calls, [['research-market.catalog', false]]);
  // No write-back side effect: the stored value is exactly what the other tab sent.
  assert.equal(storage.getItem(T.STORAGE_KEY), JSON.stringify(['research-market.catalog']));
  dispose();
});

test('corrupt storage does not throw and stays inert for that boot', () => {
  const storage = memoryStorage({ [T.STORAGE_KEY]: 'not json' });
  const face = nativeFace([]);
  const ctx = ctxFor([sidebarEntry(face)]);
  const dispose = T.installPinSync(ctx, storage, fakeWindow());
  shape(face._calls, []);
  dispose();
});

console.log(`PASS ${results.length} tests`);
for (const name of results) console.log(`  - ${name}`);
