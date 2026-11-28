// Capture the terminal before the tab changes, and never wait on Git in the
// launcher overlay. The tab resolves the repository and owns the Git jobs.
// A Sieve tab already showing this worktree is selected instead of a new one.
export function launchSieve({ where, existing, overlay, run, close, notify }) {
  try {
    if (!where.cwd || !where.space) {
      notify({ title: "Git Sieve", body: "Focus a terminal in a Git worktree first.", level: "error" });
      return;
    }
    if (existing) {
      run("tab.select", { id: existing });
      run("gitview-sieve.focus");
      return;
    }
    run("tab.new", { name: "Git Sieve", space: where.space, mod: "gitview-sieve",
      props: { cwd: where.cwd, on: where.on } });
  } finally {
    if (overlay) close(overlay);
  }
}
