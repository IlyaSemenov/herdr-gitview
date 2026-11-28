# Git Sieve for Herdr Desktop

An alternative review tab on top of **herdr-gitview**, not a separate Git
client or server. Unstaged changes sit above staged changes with independent
scrolling. Git's real index is the set that will be committed.

## Try it on a disposable worktree

1. Have Herdr Desktop 0.1.18 or newer on the client, Git on the worktree's machine, and a
   working `hc` connection for any remote space. Open Herdr.
2. Check out this branch locally and run `./herdr-app/install.sh`. This builds
   the fork's Gitview binary using Cargo. It uses the upstream installer, which
   also installs Gitview's ordinary mods and keys and sets up a personal copy
   of the Changes layout when needed. Don't run the upstream Gitview updater
   over it. To remove it, use `./herdr-app/install.sh --uninstall`.
3. Focus the terminal in the worktree. Open the command palette
   (`⌘⇧P` on macOS) and choose **Open Git Sieve**. The new tab is pinned
   to that worktree and machine. Opening it again for a worktree that
   already has a Sieve tab in the space selects that tab. A remote Herdr space uses the real index
   on the VPS through the existing core connection; no extra service or
   engine install on the VPS. From a local terminal with the app open, the
   equivalent palette action is `herdr-app do mod.open --name gitview-sieve-open`.
4. Use `j/k` or Up/Down to select, Left/Right to fold a folder, `Tab` to
   switch trees, and `Enter` (or `s`, Space) to stage/unstage a file or
   folder. The cursor stays in its tree. Select a
   folder to view its combined diff. Use the **Stage hunk** / **Unstage hunk**
   button on a textual diff header for partial staging. Type a commit message
   and click **Commit staged only**. There is no discard, push, or Commit all.

Ask the agent to pause writes to this worktree while you review. Partial
staging rechecks the rendered diff before changing the index and refuses a
stale hunk. This is not a transactional lock against external Git or a writer
that races the check. Use a dedicated review worktree for automated or
continuous agent edits. Check conflict resolution outside Sieve. Ordinary
Gitview remains available for history and comments back to the agent.

## MVP boundaries

- Whole-file stage uses the existing Gitview index operations. Only
  ordinary modified UTF-8 text files support hunks; regular new files,
  deletions, renames, binaries and mode changes require a whole-file action.
- Folder preview shows tracked changes together and appends up to 24 new
  files within a shared size limit. Review omitted or oversized files
  individually. The unified patch is color-coded, not a side-by-side editor.
- Sieve never auto-stages; tests and hooks still see the working copy. Run
  tests for the accepted commit in a clean checkout if unstaged code could
  mask a failure.

## Development

`cargo test --locked` exercises the Git engine, including real linked-worktree
stage/unstage, stale patch rejection, folder preview and an empty-index commit
guard. `node --test herdr-app/test/*.test.mjs` exercises list selection and patch
render data. The installer additionally invokes `herdr-app check` on each mod.
