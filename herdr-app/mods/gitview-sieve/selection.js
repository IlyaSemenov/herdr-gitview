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

export function patchRows(patch) {
  const out = [];
  const append = (raw) => {
    const text = raw.endsWith("\n") ? raw.slice(0, -1) : raw;
    if (text) for (const line of text.split("\n")) out.push({ text: line });
  };
  append(patch.header);
  for (const [index, raw] of patch.hunks.entries()) {
    const end = raw.indexOf("\n");
    out.push({ text: end < 0 ? raw : raw.slice(0, end), hunk: patch.partial ? index : null });
    if (end >= 0) append(raw.slice(end + 1));
  }
  for (const file of patch.extra ?? []) append(file);
  return out;
}
