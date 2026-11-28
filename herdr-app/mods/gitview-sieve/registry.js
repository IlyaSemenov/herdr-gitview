// Which worktree each open Sieve tab shows: shared "gitview.sieve",
// {<tab>: {cwd, root, on}}. Each Sieve tab writes its own entry; the
// launcher reuses the tab for the same worktree instead of opening another.
// Shared by the Sieve mods (gitview-sieve-open links to this file).

import { panes, setShared, shared, spaces } from "herdr";

const KEY = "gitview.sieve";

const sieveTabs = () => new Set(panes().filter((p) => p.mod === "gitview-sieve").map((p) => p.tab));
const isWithin = (path, root) => path === root || path.startsWith(root.replace(/\/$/, "") + "/");

/** Records the worktree a Sieve tab shows (null removes it), dropping entries of closed tabs. */
export function setSieveTab(tab, where) {
  const live = sieveTabs();
  const next = Object.fromEntries(Object.entries(shared(KEY) ?? {}).filter(([t]) => t !== tab && live.has(t)));
  if (where) next[tab] = { cwd: where.cwd ?? null, root: where.root ?? null, on: where.on ?? null };
  setShared(KEY, next);
}

/** The Sieve tab to show for a terminal location: `tab` itself when it is a Sieve tab, else the open
 *  Sieve tab in `space` whose worktree holds `cwd` on machine `on` (the deepest one), or null. */
export function findSieveTab({ space, tab, cwd, on }) {
  const live = sieveTabs();
  if (tab && live.has(tab)) return tab;
  const tabs = spaces().find((s) => s.id === space)?.tabs ?? [];
  if (!cwd || !tabs.length) return null;
  const entries = shared(KEY) ?? {};
  let best = null;
  let depth = -1;
  for (const { id } of tabs) {
    const entry = live.has(id) ? entries[id] : null;
    if (!entry || (entry.on ?? null) !== (on ?? null)) continue;
    for (const root of [entry.root, entry.cwd]) {
      if (root && isWithin(cwd, root) && root.length > depth) {
        best = id;
        depth = root.length;
      }
    }
  }
  return best;
}
