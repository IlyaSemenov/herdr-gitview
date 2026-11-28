import { View, div } from "gpui-kit";
import { checking, closeOverlay, props, run, notify } from "herdr";
import { gv, message, onArgs } from "./engine.js";
import { location } from "./layout.js";

export default class OpenSieve extends View {
  init(_p, cx) {
    if (checking()) return;
    const where = location();
    const overlay = props()?.overlay;
    cx.spawn(async () => {
      try {
        if (!where.cwd || !where.space) throw new Error("Focus a terminal in a Git worktree first");
        const status = await gv(["status", "--repo", where.cwd, ...onArgs(where.on)]);
        run("tab.new", { name: "Git Sieve", space: where.space, mod: "gitview-sieve",
          props: { root: status.root, on: where.on } });
      } catch (e) {
        notify({ title: "Git Sieve", body: message(e), level: "error" });
      } finally {
        if (overlay) closeOverlay(overlay);
      }
    });
  }
  render() { return div(); }
}
