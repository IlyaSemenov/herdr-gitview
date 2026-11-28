export const SIDES = ["changes", "staged"];

export function filesIn(status, id) {
  return status?.sections.find((s) => s.id === id)?.files ?? [];
}

// Prefer the same row (including a partially staged file). If it has left
// the tree, take the next surviving row in this tree, never the other tree.
export function restoreRow(list, old, selected) {
  const next = new Map(list.rows.map((r) => [r.key, r]));
  if (selected && next.has(selected)) return list.select(next.get(selected));
  const at = old.findIndex((r) => r.key === selected);
  const ordered = at < 0 ? [] : [...old.slice(at + 1), ...old.slice(0, at).reverse()];
  list.select(ordered.map((r) => next.get(r.key)).find(Boolean) ?? list.rows[0] ?? null);
}

export function previewArgs(list, row, side) {
  const args = side === "staged" ? ["--cached"] : [];
  if (row.kind === "file") {
    return [...args, "--path", row.file.path, "--kind", row.file.kind];
  }
  const untracked = side === "changes"
    ? filesIn(list.status, side).filter((f) => f.kind === "untracked" && f.path.startsWith(row.path)).map((f) => f.path)
    : [];
  return [...args, "--path", row.path, "--kind", "folder", "--", ...untracked.slice(0, 25)];
}

export function colorTint(base, accent, amount) {
  const b = /^#([a-f\d]{6})/i.exec(base)?.[1];
  const a = /^#([a-f\d]{6})/i.exec(accent)?.[1];
  if (!b || !a) return base;
  return "#" + [0, 2, 4].map((i) => {
    const x = parseInt(b.slice(i, i + 2), 16);
    const y = parseInt(a.slice(i, i + 2), 16);
    return Math.round(x + (y - x) * amount).toString(16).padStart(2, "0");
  }).join("");
}

export function patchRows(patch) {
  const out = [];
  let old = null;
  let next = null;
  const append = (raw, action) => {
    const text = raw.endsWith("\n") ? raw.slice(0, -1) : raw;
    if (!text) return;
    for (const line of text.split("\n")) {
      const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (h) {
        [old, next] = h.slice(1).map(Number);
        out.push({ text: line, kind: "hunk", hunk: action ?? null });
        action = null;
      } else if (old !== null && line.startsWith(" ")) {
        out.push({ text: line.slice(1), kind: "context", old: old++, new: next++ });
      } else if (old !== null && line.startsWith("+")) {
        out.push({ text: line.slice(1), kind: "add", new: next++ });
      } else if (old !== null && line.startsWith("-")) {
        out.push({ text: line.slice(1), kind: "remove", old: old++ });
      } else {
        if (line.startsWith("diff --git ")) old = next = null;
        out.push({ text: line, kind: "meta" });
      }
    }
  };
  // The selected filename is already in the toolbar. Leave the plumbing
  // headers out for single-file text diffs, but keep file boundaries for folders.
  if (!patch.partial) append(patch.header);
  for (const [index, raw] of patch.hunks.entries()) append(raw, patch.partial ? index : null);
  for (const file of patch.extra ?? []) append(file);
  return out;
}
