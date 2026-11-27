/**
 * dsh-sidebar-pin-memory — Client half.
 *
 * DSH 0.2.2-rc.5 keeps the left sidebar's "unpin" choice only in memory:
 * ui-sidebar's createPanelPins() starts from an empty array on every Client
 * boot, so panel entries moved into the More menu reappear in the main list
 * after a reload.
 *
 * This plugin does not replace the sidebar, register a slot occupant, or
 * simulate clicks. It borrows the native sidebar entry's own inject() face,
 * then persists the native `hooks.entryPins` snapshot to localStorage and
 * restores it through the native `setPinned` callback.
 *
 * The inject-face access is verified structurally and cross-checked against
 * the native shell.leading registration. Incompatible entries are ignored.
 */
window.__ModuleLoader__.load({
  id: 'dsh-sidebar-pin-memory',
  factory(require) {
    'use strict';

    var STORAGE_KEY = 'dsh-sidebar-pin-memory:v1';
    var FIXED_ID = 'plugins'; // ui-sidebar never unpins this one.
    var WARNED = false;

    function warn(message) {
      if (WARNED) return;
      WARNED = true;
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn('[dsh-sidebar-pin-memory] ' + message);
      }
    }

    function dedupe(ids) {
      var seen = Object.create(null);
      var out = [];
      for (var i = 0; i < ids.length; i += 1) {
        var id = ids[i];
        if (typeof id !== 'string' || id.length === 0 || id === FIXED_ID || seen[id]) continue;
        seen[id] = true;
        out.push(id);
      }
      return out;
    }

    /** @returns {{present: boolean, ids: string[]}} present=false means "no usable record". */
    function readSaved(storage) {
      try {
        var raw = storage.getItem(STORAGE_KEY);
        if (raw === null || raw === undefined) return { present: false, ids: [] };
        var parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || !parsed.every(function (x) { return typeof x === 'string' && x.length > 0; })) {
          warn('stored value is not a string array; ignoring it');
          return { present: false, ids: [] };
        }
        return { present: true, ids: dedupe(parsed) };
      } catch (error) {
        warn('cannot read saved pin state: ' + (error && error.message ? error.message : String(error)));
        return { present: false, ids: [] };
      }
    }

    function writeSaved(storage, ids) {
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(dedupe(Array.isArray(ids) ? ids : [])));
      } catch (error) {
        warn('cannot write saved pin state: ' + (error && error.message ? error.message : String(error)));
      }
    }

    /** SlotRegistry exposes StoredEntry, not the original register() options. */
    function isNativeSidebarEntry(entry) {
      var actions = entry?.children?.['sidebar.panellist.actions'];
      return entry?.locale === 'sidebar' && entry.store === undefined
        && actions?.kind === 'list' && actions.scope === 'root'
        && typeof entry.inject === 'function' && entry.inject.length === 0;
    }

    function hasPinHooks(injected) {
      return typeof injected?.setPinned === 'function'
        && typeof injected.hooks?.entryPins?.getSnapshot === 'function'
        && typeof injected.hooks.entryPins.subscribe === 'function';
    }

    function sharesLeadingInject(slots, native) {
      // Inspect raw registrations: a decoration may shadow the native leading entry.
      return slots.entries('shell.leading').some(entry =>
        entry.locale === 'sidebar' && entry.inject === native.inject);
    }

    /**
     * Install the persistence bridge. Returns a disposer.
     * Exposed on __test so the regression harness exercises this exact code.
     */
    function installPinSync(ctx, storage, win) {
      var slots = ctx.slots;
      var attached = null;
      var disposed = false;

      function detach() {
        if (!attached) return;
        var previous = attached;
        attached = null;
        previous.dispose();
      }

      function tryAttach() {
        if (disposed) return;
        try {
          var spec = slots.spec('sidebar');
          var winners = slots.entriesOfSlot('sidebar');
          var native = winners.length === 1 ? winners[0] : undefined;
          var compatible = spec?.kind === 'single' && spec.scope === 'root'
            && isNativeSidebarEntry(native) && sharesLeadingInject(slots, native);
          if (compatible && attached?.entry === native) return;
          detach();
          if (!compatible) {
            if (native) warn('native sidebar registration not recognized; staying inert');
            return;
          }
          var injected = native.inject();
          if (!hasPinHooks(injected)) {
            warn('native pin hooks are unavailable; staying inert');
            return;
          }
          attached = { entry: native, dispose: bindPins(injected) };
        } catch (error) {
          warn('cannot attach to the sidebar: ' + (error?.message ?? String(error)));
        }
      }

      function bindPins(injected) {
        var setPinned = injected.setPinned;
        var entryPins = injected.hooks.entryPins;
        var restoring = false;

        function restore(ids) {
          restoring = true;
          try {
            var current = entryPins.getSnapshot() || [];
            var target = Object.create(null);
            for (var t = 0; t < ids.length; t += 1) target[ids[t]] = true;
            for (var c = 0; c < current.length; c += 1) {
              if (!target[current[c]]) setPinned(current[c], true);
            }
            for (var n = 0; n < ids.length; n += 1) {
              if (current.indexOf(ids[n]) === -1) setPinned(ids[n], false);
            }
          } finally {
            restoring = false;
          }
        }

        var saved = readSaved(storage);
        if (saved.present) {
          restore(saved.ids);
        } else {
          // No prior choice: adopt whatever the native sidebar currently has.
          writeSaved(storage, entryPins.getSnapshot() || []);
        }

        var offPins = entryPins.subscribe(function () {
          if (restoring) return;
          writeSaved(storage, entryPins.getSnapshot() || []);
        });

        function onStorage(event) {
          if (event.key !== STORAGE_KEY || event.newValue == null) return;
          if (event.storageArea && event.storageArea !== storage) return;
          try {
            var next = readSaved(storage);
            if (next.present) restore(next.ids);
          } catch (error) {
            warn('cannot restore the updated pin state: ' + (error?.message ?? String(error)));
          }
        }
        try {
          win.addEventListener('storage', onStorage);
        } catch (error) {
          offPins();
          throw error;
        }
        return function () {
          win.removeEventListener('storage', onStorage);
          offPins();
        };
      }

      var offSlots = [];
      try {
        offSlots.push(slots.subscribe('sidebar', tryAttach));
        offSlots.push(slots.subscribe('shell.leading', tryAttach));
        tryAttach();
      } catch (error) {
        for (var off of offSlots.splice(0)) off();
        detach();
        warn('cannot subscribe to sidebar registrations: ' + (error?.message ?? String(error)));
      }

      return function dispose() {
        if (disposed) return;
        disposed = true;
        for (var off of offSlots.splice(0)) off();
        detach();
      };
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        var storage;
        try {
          storage = window.localStorage;
        } catch (error) {
          storage = null;
        }
        if (!storage) {
          warn('localStorage unavailable; pin choices will not survive a reload');
          return;
        }
        ctx.effect(() => installPinSync(ctx, storage, window), 'sidebar-pin-memory: persist native pin state');
      },
      __test: {
        STORAGE_KEY: STORAGE_KEY,
        FIXED_ID: FIXED_ID,
        dedupe: dedupe,
        readSaved: readSaved,
        writeSaved: writeSaved,
        isNativeSidebarEntry: isNativeSidebarEntry,
        sharesLeadingInject: sharesLeadingInject,
        installPinSync: installPinSync,
      },
    };
  },
});
