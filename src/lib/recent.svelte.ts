/**
 * The timelines this device has opened, newest first, for the home (`localStorage`, never sent). Each
 * keeps the links it was opened with and its name as last seen, plus the last copy of the timeline
 * itself, which opens read-only when there's no connection, and the changes that haven't reached the
 * server yet.
 */

import { cleanDoc, type Doc, type Op } from '../../shared/model.mjs';

export interface Recent {
  /** The view key: both roles know it, so it names the timeline. */
  view: string;
  edit?: string;
  name: string;
  at: number;
}

const KEY = 'linea:recent';
const COPY = (view: string) => `linea:copy:${view}`;
const UNSENT = (view: string, cid = '') => `linea:unsent:${view}:${cid}`;
/** Timelines only looked at. One with an edit link stays until it's removed: the link is the only way back. */
const MAX_VIEWED = 60;
/** A change this old no longer goes out by itself: it would win over what others did since. */
const UNSENT_FOR = 7 * 86_400_000;

function read(): Recent[] {
  const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
  if (!Array.isArray(list)) return [];
  const byView = new Map<string, Recent>();
  for (const r of list) {
    if (!r || typeof r.view !== 'string') continue;
    const edit = typeof r.edit === 'string' ? r.edit : undefined;
    const twin = byView.get(r.view);
    if (twin) twin.edit ??= edit;
    else byView.set(r.view, { view: r.view, edit, name: typeof r.name === 'string' ? r.name : '', at: Number.isFinite(r.at) && Math.abs(r.at) < 8e15 ? r.at : Date.now() });
  }
  return [...byView.values()];
}

function load(): Recent[] {
  try {
    return read();
  } catch {
    return [];
  }
}

export const recent = $state<{ list: Recent[] }>({ list: load() });

/** Whether this browser keeps the list at all (a private window may not). */
function keeps() {
  try {
    localStorage.setItem('linea:probe', '1');
    localStorage.removeItem('linea:probe');
    return true;
  } catch {
    return false;
  }
}
export const storage = $state({ keeps: keeps() });

/** The list on the device is behind this page's: it couldn't be written. */
let behind = false;

/** Changes the list as it is on the device now, which another tab may have added to. */
function update(change: (list: Recent[]) => Recent[]) {
  let now = recent.list;
  if (!behind) {
    try {
      now = read();
    } catch {}
  }
  let viewed = 0;
  const next: Recent[] = [];
  for (const r of change(now)) {
    if (r.edit || ++viewed <= MAX_VIEWED) next.push(r);
    else drop(r.view);
  }
  recent.list = next;
  behind = !put(KEY, JSON.stringify(next));
  storage.keeps = !behind;
}

addEventListener('storage', (event) => {
  if (event.key === KEY) recent.list = load();
});

/** Writes a value, and makes room for it when the storage is full: the copies for opening without a
 *  connection go, the oldest first. */
function put(key: string, value: string): boolean {
  const write = () => {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  };
  if (write()) return true;
  try {
    const age = new Map(recent.list.map((r) => [COPY(r.view), r.at]));
    const copies = Object.keys(localStorage).filter((k) => k.startsWith(COPY('')) && k !== key);
    copies.sort((a, b) => (age.get(a) ?? 0) - (age.get(b) ?? 0));
    for (const copy of copies) {
      localStorage.removeItem(copy);
      if (write()) return true;
    }
  } catch {}
  return false;
}

function drop(view: string) {
  try {
    localStorage.removeItem(COPY(view));
    for (const key of unsentKeys(view)) localStorage.removeItem(key);
  } catch {}
}

/** Notes a timeline as opened (or renamed). An edit key, once known here, stays. */
export function remember(entry: { view: string; edit?: string; name: string }) {
  update((list) => {
    const old = list.find((r) => r.view === entry.view);
    const next: Recent = { view: entry.view, edit: entry.edit ?? old?.edit, name: entry.name, at: Date.now() };
    return [next, ...list.filter((r) => r.view !== entry.view)];
  });
}

/** New links: the entry follows them, its copy too. */
export function rekeyed(oldView: string, keys: { edit: string; view: string }) {
  const old = recent.list.find((r) => r.view === oldView);
  const copy = loadCopy(oldView);
  forget(oldView);
  remember({ view: keys.view, edit: keys.edit, name: old?.name ?? '' });
  if (copy) keepCopy(keys.view, copy.doc, copy.seq);
}

export function forget(view: string) {
  update((list) => list.filter((r) => r.view !== view));
  drop(view);
}

export function keepCopy(view: string, doc: Doc, seq: number) {
  // Without room even then, the timeline still works, only not offline.
  put(COPY(view), JSON.stringify({ doc, seq }));
}

export function loadCopy(view: string): { doc: Doc; seq: number } | null {
  try {
    const copy = JSON.parse(localStorage.getItem(COPY(view)) ?? 'null');
    const doc = cleanDoc(copy?.doc);
    // A number that isn't one: the server then sends the whole timeline.
    return doc ? { doc, seq: Number.isInteger(copy.seq) ? copy.seq : -1 } : null;
  } catch {
    return null;
  }
}

/* ── changes on their way: kept until the server has them, so closing the page loses none ── */

export interface Unsent {
  /** The page that made it, and its own name for it: sent twice, the server takes it once. */
  cid: string;
  b: string;
  ops: Op[];
}

const unsentKeys = (view: string) => Object.keys(localStorage).filter((k) => k.startsWith(UNSENT(view)));

/** This page's changes the server hasn't taken yet. */
export function keepUnsent(view: string, cid: string, list: Unsent[]) {
  if (!list.length) {
    try {
      localStorage.removeItem(UNSENT(view, cid));
    } catch {}
  } else put(UNSENT(view, cid), JSON.stringify({ at: Date.now(), list: list.map(({ b, ops }) => ({ b, ops })) }));
}

/** What this and earlier pages on this device left, the oldest page first. */
export function loadUnsent(view: string): Unsent[] {
  const found: { at: number; list: Unsent[] }[] = [];
  try {
    for (const key of unsentKeys(view)) {
      const cid = key.slice(UNSENT(view).length);
      let kept: { at?: unknown; list?: unknown } | null = null;
      try {
        kept = JSON.parse(localStorage.getItem(key) ?? 'null');
      } catch {}
      const at = typeof kept?.at === 'number' ? kept.at : 0;
      if (!Array.isArray(kept?.list) || Date.now() - at > UNSENT_FOR) localStorage.removeItem(key);
      else found.push({ at, list: kept.list.filter((p) => typeof p?.b === 'string' && Array.isArray(p.ops)).map((p) => ({ cid, b: p.b, ops: p.ops })) });
    }
  } catch {}
  return found.sort((a, b) => a.at - b.at).flatMap((f) => f.list);
}

/** One of another page's changes has arrived. */
export function dropUnsent(view: string, cid: string, b: string) {
  try {
    const key = UNSENT(view, cid);
    const kept = JSON.parse(localStorage.getItem(key) ?? 'null');
    const list = (kept?.list ?? []).filter((p: Unsent) => p?.b !== b);
    if (list.length) localStorage.setItem(key, JSON.stringify({ ...kept, list }));
    else localStorage.removeItem(key);
  } catch {}
}

/** The view key a key belongs to, if this device has seen it (for an edit link opened offline). */
export const viewOf = (key: string) => recent.list.find((r) => r.view === key || r.edit === key)?.view ?? null;
