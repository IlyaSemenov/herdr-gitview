import { div, View } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState } from "gpui-base";
import { checking, props, focused, panes, theme, nextCommand } from "herdr";
import { gv, message, onArgs } from "./engine.js";
import { FileList } from "./filelist.js";
import { takeKeyboard } from "./modkit.js";
import { Scroller } from "./scroller.js";
import { setSieveTab } from "./registry.js";
import { SIDES, colorTint, filesIn, patchRows, previewArgs, restoreRow } from "./selection.js";

const ROW = 23;
const DIFF = 20;
const repoArgs = (where) => ["--repo", where.root || where.cwd, ...(where.root ? ["--root"] : []), ...onArgs(where.on)];
const rowPath = (row) => row.kind === "dir" ? row.path : row.file.path;
const button = (t, text, click) => div().px(8).py(2).rounded(4).text_size(11).bg(t.raised).cursor_pointer()
  .hover((s) => s.bg(t.selected)).on_click((_e, cx) => click(cx)).child(text);
const label = (t, text) => div().text_color(t.muted).child(text);

export default class Sieve extends View {
  init(_p, cx) {
    this.where = props() ?? {};
    this.tab = null;
    this.side = "changes";
    this.handle = cx.focus_handle();
    this.lists = Object.fromEntries(SIDES.map((s) => [s, new FileList({ sections: [] }, this.where)]));
    this.scrollers = Object.fromEntries(SIDES.map((s) => [s, new Scroller("sieve-" + s)]));
    this.diffScroll = new Scroller("sieve-diff", { horizontal: true });
    this.diffRows = [];
    this.message = "";
    this.commitInput = TextareaState.new({ placeholder: "Commit message", rows: 1 });
    this.commitInput.on("focus", () => { this.inMessage = true; });
    this.commitInput.on("blur", () => { this.inMessage = false; });
    this.commitInput.on("change", (_e, cx) => cx.notify());
    if (checking()) return;
    // The launcher overlay creates this tab inside its own run("tab.new"),
    // so host calls made synchronously here belong to the overlay and are
    // cancelled when it closes, leaving their promises pending forever.
    // Start them only after yielding.
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      this.start(cx);
    });
  }

  start(cx) {
    // A new tab takes focus, so the focused tab is this copy's if it holds a Sieve pane.
    const tab = focused()?.tab;
    this.tab = panes().some((p) => p.tab === tab && p.mod === "gitview-sieve") ? tab : null;
    if (this.tab) {
      setSieveTab(this.tab, this.where);
      takeKeyboard(this, cx);
    }
    // "focus": from pane.go, or from the launcher reusing this tab (sent to
    // every Sieve copy, so only the shown one takes the keyboard).
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus" && !this.inMessage && this.tab && focused()?.tab === this.tab) takeKeyboard(this, cx);
      }
    });
    if (!this.where.cwd && !this.where.root) return;
    this.refresh(cx);
    cx.timer.every(5000, (cx) => {
      if (focused()?.tab === this.tab && !this.busy) this.refresh(cx, true);
    });
  }

  async close() {
    if (this.tab) setSieveTab(this.tab, null);
  }

  refresh(cx, quiet = false) {
    if (this.loading || this.busy) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const stat = await gv(["status", ...repoArgs(this.where)]);
        this.status = stat;
        this.statusError = null;
        // Resolve nested terminal cwd once; all subsequent writes use the
        // exact same root, never a new focused pane.
        if (stat.root !== this.where.root) {
          this.where = { ...this.where, root: stat.root };
          if (this.tab) setSieveTab(this.tab, this.where);
        }
        for (const side of SIDES) {
          const list = this.lists[side];
          const selected = list.row()?.key;
          const old = list.rows;
          list.status = { sections: [{ id: side, files: filesIn(stat, side) }] };
          list.rebuild(true);
          restoreRow(list, old, selected);
        }
        this.readDiff(cx, quiet);
      } catch (e) {
        this.status = null;
        this.statusError = message(e);
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  readDiff(cx, quiet = false) {
    const side = this.side;
    const list = this.lists[side];
    const row = list.row();
    const ticket = this.ticket = (this.ticket ?? 0) + 1;
    if (!row || row.key !== this.preview?.key || !quiet) {
      this.preview = null;
      this.diffRows = [];
      this.diffScroll.top = 0;
      this.diffScroll.resetX();
      this.diffError = null;
    }
    if (!row) return;
    cx.spawn(async (cx) => {
      try {
        const p = await gv(["sieve-diff", ...repoArgs(this.where), ...previewArgs(list, row, side)]);
        if (ticket !== this.ticket) return;
        this.preview = { ...p, key: row.key, side, path: rowPath(row) };
        this.diffRows = patchRows(p);
        this.diffScroll.setContent(this.diffRows.reduce((n, r) => Math.max(n, r.text.length), 0) * 8 + 85);
        this.diffError = null;
      } catch (e) {
        if (ticket !== this.ticket) return;
        this.preview = null;
        this.diffRows = [];
        this.diffError = message(e);
      } finally {
        if (ticket === this.ticket) cx.notify();
      }
    });
  }

  pick(side, row, cx) {
    if (!row) return;
    this.side = side;
    this.lists[side].select(row);
    this.scrollers[side].reveal(this.lists[side].selectedIndex());
    this.readDiff(cx);
    cx.notify();
  }

  write(args, cx, onSuccess) {
    if (!this.status || this.busy || this.loading || filesIn(this.status, "conflicts").length) return;
    this.busy = true;
    this.message = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const result = await gv([args[0], ...repoArgs(this.where), ...args.slice(1)]);
        onSuccess?.(result);
      } catch (e) {
        this.message = message(e);
      } finally {
        this.busy = false;
        this.refresh(cx, true);
        cx.notify();
      }
    });
  }

  whole(cx) {
    const list = this.lists[this.side];
    const row = list.row();
    if (!row) return;
    if (this.preview?.key !== row.key || this.preview.omitted) {
      this.message = "Wait for the complete preview, or review this folder file by file.";
      cx.notify();
      return;
    }
    this.write([this.side === "staged" ? "unstage" : "stage", "--section", this.side, "--", ...list.filesOf(row)], cx);
  }

  hunk(index, cx) {
    const p = this.preview;
    if (!p?.partial || p.key !== this.lists[this.side].row()?.key || p.side !== this.side) return;
    this.write(["sieve-hunk", "--path", p.path, "--hash", p.hash, "--hunk", String(index),
      ...(p.side === "staged" ? ["--cached"] : [])], cx);
  }

  key(e, cx) {
    if (this.inMessage || e.modifiers?.control || e.modifiers?.alt || e.modifiers?.platform) return;
    const list = this.lists[this.side];
    const row = list.row();
    if (e.key === "tab") {
      const side = this.side === "changes" ? "staged" : "changes";
      this.side = side;
      this.readDiff(cx);
    } else if (["j", "k", "down", "up"].includes(e.key)) {
      this.pick(this.side, list.step(e.key === "k" || e.key === "up" ? -1 : 1), cx);
    } else if (row?.kind === "dir" && ["left", "right"].includes(e.key)) {
      if (row.collapsed === (e.key === "right")) list.toggleFold(row);
    } else if (["enter", "s", "space"].includes(e.key)) this.whole(cx);
    else if (e.key === "r") this.refresh(cx);
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  tree(t, side) {
    const list = this.lists[side];
    const selected = list.row()?.key;
    const scroll = this.scrollers[side];
    const active = side === this.side;
    const action = side === "changes" ? "Stage" : "Unstage";
    scroll.measure(list.rows.map(() => ROW));
    return v_flex().flex_1().min_h(0).overflow_hidden()
      .child(h_flex().w_full().h(34).flex_shrink_0().px(10).gap(7).bg(t.chrome)
        .border_b_1().border_color(t.border)
        .child(div().text_size(12).font_weight(600).child(side === "changes" ? "Unstaged" : "Staged"))
        .child(label(t, String(list.files())).text_size(11))
        .child(div().flex_1())
        .child(selected && active ? button(t, action, (cx) => {
          this.handle.focus();
          this.whole(cx);
        }) : label(t, action).text_size(11).px(8)))
      .child(list.rows.length ? scroll.view(t, (i) => {
        const row = list.rows[i];
        const dir = row.kind === "dir";
        const letter = dir ? "" : row.file.letter || "?";
        const icon = dir ? null : div().w(16).h(15).rounded(3).text_size(10).font_weight(700)
          .flex().items_center().justify_center()
          .text_color(letter === "D" ? t.ansi1 : /^[AU?+]$/.test(letter) ? t.ansi2 : t.ansi3).child(letter === "U" ? "+" : letter);
        return h_flex().id(row.key).h(ROW).w_full().gap(5).pr(7).pl(8 + row.depth * 13).cursor_pointer()
          .when(selected === row.key && active, (el) => el.bg(t.selected))
          .hover((el) => el.bg(selected === row.key && active ? t.selected : t.hover))
          .on_click((_e, cx) => { this.handle.focus(); this.pick(side, row, cx); })
          .child(dir ? div().w(16).text_color(t.muted).child(row.collapsed ? "▸" : "▾").on_click((_e, cx) => {
            this.handle.focus();
            list.toggleFold(row); this.pick(side, row, cx); cx.stop_propagation();
          }) : icon)
          .child(div().flex_1().min_w(0).truncate().text_size(12).child(dir ? row.name : row.file.path.split("/").at(-1)));
      }) : label(t, this.loading ? "Loading…" : side === "changes" ? "No unstaged changes" : "No staged changes")
        .text_size(11).px(10).py(9));
  }

  render(cx) {
    const t = theme();
    const row = this.lists[this.side].row();
    const view = this.preview;
    this.diffScroll.measure(this.diffRows.map(() => DIFF));
    const conflict = filesIn(this.status, "conflicts").length;
    const staged = filesIn(this.status, "staged").length;
    const commitReady = Boolean(staged && !conflict && !this.busy && !this.loading && this.commitInput.value().trim());
    const path = this.where.root || this.where.cwd;
    const title = [path?.split("/").at(-1), this.status?.branch, this.where.on].filter(Boolean).join("  /  ");
    const footer = conflict ? "Unmerged files: resolve conflicts in the terminal first"
      : this.statusError || this.message || (this.busy ? "Updating index…" : "");
    const num = (n) => div().w(38).flex_shrink_0().pr(7).text_right().text_size(10).text_color(t.muted).child(n == null ? "" : String(n));
    return v_flex().id("git-sieve").size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .child(h_flex().px(10).h(31).flex_shrink_0().gap(8).bg(t.chrome).border_b_1().border_color(t.border)
        .child(div().flex_1().truncate().text_size(12).font_weight(600).child(title || "Git Sieve"))
        .child(label(t, "↑↓  Select  ·  ←→  Fold  ·  Tab  Switch  ·  ⏎  Stage").text_size(11)))
      // h_flex centers its children vertically by default. Explicitly
      // stretch BOTH columns so the three flex scroll regions have height.
      .child(h_flex().items_stretch().flex_1().min_h(0)
        .child(v_flex().w(288).flex_shrink_0().min_h(0).border_r_1().border_color(t.border)
          .child(this.tree(t, "changes"))
          .child(div().h(1).flex_shrink_0().bg(t.border))
          .child(this.tree(t, "staged")))
        .child(v_flex().flex_1().min_w(0).min_h(0)
          .child(h_flex().h(34).flex_shrink_0().px(10).bg(t.chrome).border_b_1().border_color(t.border)
            .child(div().flex_1().truncate().text_size(12).font_weight(600).child(row ? rowPath(row) : "Diff")))
          .when(Boolean(view?.omitted), (el) => el.child(label(t, "Some new files are omitted. Review them individually.").text_size(11).px(10).py(5)))
          .child(this.diffRows.length ? this.diffScroll.view(t, (i) => {
            const line = this.diffRows[i];
            const accent = line.kind === "add" ? t.ansi2 : line.kind === "remove" ? t.ansi1 : null;
            return h_flex().id("patch-" + i).h(DIFF).w_full().overflow_hidden()
              .when(Boolean(accent), (el) => el.bg(colorTint(t.background, accent, 0.15)))
              .when(line.kind === "hunk" || line.kind === "meta", (el) => el.bg(t.chrome))
              .child(num(line.old)).child(num(line.new))
              .child(div().w(1).h_full().flex_shrink_0().bg(t.border))
              .child(div().ml(7).flex_1().min_w(0).h_full().relative().overflow_hidden()
                .child(div().absolute().left(line.kind === "hunk" ? 0 : -this.diffScroll.left).h_full()
                  .flex().items_center().font_family("monospace").text_size(12).whitespace_nowrap()
                  .text_color(line.kind === "hunk" || line.kind === "meta" ? t.muted : t.foreground).child(line.text)))
              .when(line.hunk != null, (el) => el.child(div().pr(8).child(button(t, this.side === "staged" ? "Unstage hunk" : "Stage hunk", (cx) => this.hunk(line.hunk, cx)))));
          }) : label(t, this.diffError ?? (row ? (this.preview ? "No textual diff" : "Loading diff…") : "Select a change to see its diff"))
            .flex_1().px(10).py(8).text_size(12))
          .when(Boolean(footer), (el) => el.child(label(t, footer).px(10).py(5).text_size(11)))
          .child(h_flex().min_h(43).flex_shrink_0().px(10).gap(8).bg(t.chrome).border_t_1().border_color(t.border)
            .child(div().flex_1().min_w(0).child(Textarea.new(this.commitInput)))
            .child(commitReady ? button(t, "Commit staged only", (cx) => {
              const text = this.commitInput.value().trim();
              if (text) this.write(["sieve-commit", "--", text], cx, (r) => {
                this.message = r.summary ?? "Committed staged changes";
                this.commitInput.set_value("");
              });
            }) : label(t, "Commit staged only").text_size(11).px(8)))));
  }
}
