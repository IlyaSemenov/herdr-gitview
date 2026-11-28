import "./stub.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { FileList } from "../mods/gitview/filelist.js";
import { patchRows, previewArgs, restoreRow } from "../mods/gitview-sieve/selection.js";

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
