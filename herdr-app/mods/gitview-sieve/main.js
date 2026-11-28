import { div, View } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState } from "gpui-base";
import { checking, props, focused, theme } from "herdr";
import { gv, message, onArgs } from "./engine.js";
import { FileList } from "./filelist.js";
import { Scroller } from "./scroller.js";
import { SIDES, filesIn, patchRows, previewArgs, restoreRow } from "./selection.js";

const ROW = 27;
const DIFF = 22;
const repoArgs = (where) => ["--repo", where.root, "--root", ...onArgs(where.on)];
const rowPath = (row) => row.kind === "dir" ? row.path : row.file.path;
const button = (t, text, click) => div().px(8).py(3).rounded(4).bg(t.raised).cursor_pointer()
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
    if (checking() || !this.where.root) return;
    this.refresh(cx);
    cx.timer.every(5000, (cx) => {
      if (focused()?.tab === this.tab && !this.busy) this.refresh(cx, true);
    });
  }

  refresh(cx, quiet = false) {
    if (this.loading || this.busy) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const stat = await gv(["status", ...repoArgs(this.where)]);
        this.status = stat;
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
        this.message = message(e);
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
        this.diffScroll.setContent(Math.min(18000, this.diffRows.reduce((n, r) => Math.max(n, r.text.length), 0) * 8 + 180));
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
    } else if (row?.kind === "dir" && ["left", "right", "enter"].includes(e.key)) {
      if (e.key === "enter" || row.collapsed === (e.key === "right")) list.toggleFold(row);
    } else if (e.key === "s" || e.key === "space") this.whole(cx);
    else if (e.key === "r") this.refresh(cx);
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  tree(t, side) {
    const list = this.lists[side];
    const selected = list.row()?.key;
    const scroll = this.scrollers[side];
    scroll.measure(list.rows.map(() => ROW));
    return v_flex().flex_1().min_h(0)
      .child(h_flex().w_full().h(30).px(8).gap(8).items_center().bg(t.chrome)
        .child(this.side === side ? "●" : "○").child(side === "changes" ? "Unstaged" : "Staged")
        .child(label(t, String(list.files())))
        .child(div().flex_1())
        .when(Boolean(selected) && this.side === side, (el) => el.child(button(t, side === "changes" ? "Stage" : "Unstage", (cx) => this.whole(cx)))))
      .child(scroll.view(t, (i) => {
        const row = list.rows[i];
        return h_flex().id(row.key).h(ROW).w_full().gap(6).pr(4).pl(8 + row.depth * 14).items_center().cursor_pointer()
          .when(selected === row.key, (el) => el.bg(this.side === side ? t.selected : t.hover))
          .hover((el) => el.bg(t.hover))
          .on_click((_e, cx) => { this.handle.focus(); this.pick(side, row, cx); })
          .child(row.kind === "dir" ? button(t, row.collapsed ? "▸" : "▾", (cx) => {
            list.toggleFold(row); cx.stop_propagation(); cx.notify();
          }) : label(t, row.file.letter))
          .child(div().flex_1().min_w(0).truncate().child(row.kind === "dir" ? row.name : row.file.path.split("/").at(-1)));
      }));
  }

  render(cx) {
    this.tab ??= focused()?.tab;
    const t = theme();
    const row = this.lists[this.side].row();
    const view = this.preview;
    this.diffScroll.measure(this.diffRows.map(() => DIFF));
    const conflict = filesIn(this.status, "conflicts").length;
    const commitReady = Boolean(filesIn(this.status, "staged").length && !conflict && !this.busy && !this.loading);
    return v_flex().id("git-sieve").size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .on_mouse_down("left", (_e, cx) => { if (!this.inMessage) this.handle.focus(); cx.notify(); })
      .child(h_flex().gap(10).px(10).h(37).items_center().bg(t.chrome)
        .child("Git Sieve").child(label(t, [this.where.on, this.where.root, this.status?.branch].filter(Boolean).join(" · "))))
      .child(h_flex().flex_1().min_h(0)
        .child(v_flex().w(300).min_h(0).gap(1).child(this.tree(t, "changes")).child(this.tree(t, "staged")))
        .child(v_flex().flex_1().min_w(0).min_h(0).pl(2)
          .child(div().h(30).px(8).truncate().child(this.diffError ?? (row ? rowPath(row) : "Select a change")))
          .when(Boolean(view?.omitted), (el) => el.child(label(t, "Some new files are omitted in this folder preview; review them individually.")))
          .child(this.diffScroll.view(t, (i) => {
            const line = this.diffRows[i];
            const syntax = line.text.startsWith("+") && !line.text.startsWith("+++") ? t.ansi2
              : line.text.startsWith("-") && !line.text.startsWith("---") ? t.ansi1 : t.foreground;
            return h_flex().id("patch-" + i).h(DIFF).px(8).gap(8).items_center()
              .when(line.hunk != null, (el) => el.child(button(t, this.side === "staged" ? "Unstage hunk" : "Stage hunk", (cx) => this.hunk(line.hunk, cx))))
              .child(div().text_color(syntax).text_size(12).font_family("monospace").child(line.text));
          }))))
      .child(h_flex().h(34).px(8).gap(8).items_center().bg(t.chrome)
        .child(label(t, "j/k navigate · Tab switch tree · s stage/unstage · r refresh"))
        .child(label(t, conflict ? "Unmerged files: resolve in the terminal before staging" : this.message || (this.busy ? "Updating index…" : ""))))
      .child(h_flex().min_h(40).px(8).gap(8).items_center()
        .child(div().flex_1().child(Textarea.new(this.commitInput)))
        .when(commitReady, (el) => el.child(button(t, "Commit staged only", (cx) => {
          const text = this.commitInput.value().trim();
          if (text) this.write(["sieve-commit", "--", text], cx, (r) => {
            this.message = r.summary ?? "Committed staged changes";
            this.commitInput.set_value("");
          });
        }))));
  }
}
