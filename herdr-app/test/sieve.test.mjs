import { reset } from "./stub.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { FileList } from "../mods/gitview/filelist.js";
import { launchSieve } from "../mods/gitview-sieve-open/launch.js";
import { patchRows, previewArgs, restoreRow } from "../mods/gitview-sieve/selection.js";
const { findSieveTab, setSieveTab } = await import("../mods/gitview-sieve/registry.js");

const file = (path, kind = "modified") => ({ path, kind });
const list = (files, side = "changes") => {
  const f = new FileList({ sections: [{ id: side, files }] }, {});
  f.rebuild(true);
  return f;
};

test("stage keeps the unstaged cursor on the next row, not the staged copy", () => {
  const before = list([file("a"), file("b"), file("c")]);
  const after = list([file("a"), file("c")]);
  restoreRow(after, before.rows, "changes:b");
  assert.equal(after.row().file.path, "c");
  const remaining = list([file("a")]);
  restoreRow(remaining, after.rows, "changes:c");
  assert.equal(remaining.row().file.path, "a");
  const empty = list([]);
  restoreRow(empty, remaining.rows, "changes:a");
  assert.equal(empty.row(), null);
});

test("partial stage keeps the same file selected; both trees track it independently", () => {
  const pending = list([file("a"), file("b")]);
  const staged = list([file("b")], "staged");
  restoreRow(pending, pending.rows, "changes:b");
  restoreRow(staged, [], null);
  assert.equal(pending.row().key, "changes:b");
  assert.equal(staged.row().key, "staged:b");
});

test("folder previews include untracked files without changing the cached-side scope", () => {
  const pending = list([file("src/e"), file("src/new", "untracked"), file("outside", "untracked")]);
  assert.deepEqual(previewArgs(pending, pending.rows[0], "changes"),
    ["--path", "src/", "--kind", "folder", "--", "src/new"]);
  const staged = list([file("src/e")], "staged");
  assert.deepEqual(previewArgs(staged, staged.rows[0], "staged"), ["--cached", "--path", "src/", "--kind", "folder", "--"]);
});

test("only supported hunk headers render an action", () => {
  const hunks = ["@@ -1 +1 @@\n-old\n+new\n", "@@ -8 +8 @@\n-before\n+after\n"];
  const base = { header: "diff --git a/x b/x\n", hunks };
  assert.deepEqual(patchRows({ ...base, partial: true }).filter((row) => row.hunk != null).map((row) => row.hunk), [0, 1]);
  assert.equal(patchRows({ ...base, partial: false }).some((row) => row.hunk != null), false);
});

test("launcher opens again after closing, and carries the new terminal's target", () => {
  const events = [];
  const args = {
    run: (name, props) => events.push([name, props]),
    close: (id) => events.push(["close", id]),
    notify: (n) => events.push(["notify", n.body]),
    overlay: "mod-gitview-sieve-open",
  };
  launchSieve({ ...args, where: { space: "space1", cwd: "/local/demo", on: null } });
  // The app closes the tab; no Sieve launcher state must survive that.
  launchSieve({ ...args, where: { space: "space2", cwd: "/remote/app/src", on: "vps" } });
  launchSieve({ ...args, where: {} });
  assert.deepEqual(events, [
    ["tab.new", { name: "Git Sieve", space: "space1", mod: "gitview-sieve", props: { cwd: "/local/demo", on: null } }],
    ["close", args.overlay],
    ["tab.new", { name: "Git Sieve", space: "space2", mod: "gitview-sieve", props: { cwd: "/remote/app/src", on: "vps" } }],
    ["close", args.overlay],
    ["notify", "Focus a terminal in a Git worktree first."],
    ["close", args.overlay],
  ]);
});

test("launcher selects the Sieve tab already showing this worktree", () => {
  const events = [];
  launchSieve({ where: { space: "space1", cwd: "/local/demo/src", on: null }, existing: "tab7", overlay: "mod-gitview-sieve-open",
    run: (name, props) => events.push([name, props]), close: (id) => events.push(["close", id]), notify: () => {} });
  assert.deepEqual(events, [["tab.select", { id: "tab7" }], ["gitview-sieve.focus", undefined], ["close", "mod-gitview-sieve-open"]]);
});

test("a Sieve tab is found by its worktree, machine and space, the deepest root first", () => {
  const sieve = (tab) => ({ pane: "p-" + tab, tab, mod: "gitview-sieve" });
  reset({
    spaces: [{ id: "s1", tabs: [{ id: "term" }, { id: "outer" }, { id: "inner" }, { id: "vps" }, { id: "gone" }] }, { id: "s2", tabs: [{ id: "other" }] }],
    panes: [{ pane: "pt", tab: "term", terminal: "t1" }, sieve("outer"), sieve("inner"), sieve("vps"), sieve("other")],
  });
  setSieveTab("outer", { cwd: "/repo/docs", root: "/repo" });
  setSieveTab("inner", { cwd: "/repo/vendor/lib", root: "/repo/vendor/lib" });
  setSieveTab("vps", { cwd: "/repo", root: "/repo", on: "vps" });
  setSieveTab("other", { cwd: "/elsewhere", root: "/elsewhere" });
  assert.equal(findSieveTab({ space: "s1", tab: "term", cwd: "/repo/src" }), "outer");
  assert.equal(findSieveTab({ space: "s1", tab: "term", cwd: "/repo/vendor/lib/x" }), "inner");
  assert.equal(findSieveTab({ space: "s1", tab: "term", cwd: "/repo", on: "vps" }), "vps");
  assert.equal(findSieveTab({ space: "s1", tab: "term", cwd: "/repository" }), null);
  assert.equal(findSieveTab({ space: "s1", tab: "term", cwd: "/elsewhere" }), null);
  // Pressed inside a Sieve tab (a mod pane has no terminal folder): that tab.
  assert.equal(findSieveTab({ space: "s1", tab: "inner", cwd: "/Users/me" }), "inner");
  setSieveTab("outer", null);
  assert.equal(findSieveTab({ space: "s1", tab: "term", cwd: "/repo/src" }), null);
});

test("diff line numbers follow the two sides independently and reset per file", () => {
  const rows = patchRows({ partial: false, header: "diff --git a/a b/a\n--- a/a\n+++ b/a\n",
    hunks: ["@@ -4,3 +9,3 @@\n context\n--- old text\n+++ new text\n tail\n"],
    extra: ["diff --git a/b b/b\n--- /dev/null\n+++ b/b\n@@ -0,0 +1 @@\n+new\n"] });
  assert.deepEqual(rows.filter((r) => r.old != null || r.new != null), [
    { text: "context", kind: "context", old: 4, new: 9 },
    { text: "-- old text", kind: "remove", old: 5 },
    { text: "++ new text", kind: "add", new: 10 },
    { text: "tail", kind: "context", old: 6, new: 11 },
    { text: "new", kind: "add", new: 1 },
  ]);
});
