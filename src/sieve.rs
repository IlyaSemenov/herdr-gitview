//! Native Sieve's deliberately small Git write surface.
use std::{path::Path, time::Duration};

use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};

use crate::{
    appfile::{digest, inside},
    deadline::output_within,
    git::Repo,
    remote::Run,
};

const MAX_DIFF: usize = 384 * 1024;
const MAX_NEW_FILES: usize = 24;
const LIMIT: Duration = Duration::from_secs(25);

fn diff_bytes(repo: &Repo, cached: bool, path: &str, untracked: bool) -> Result<Vec<u8>> {
    inside(path)?;
    if untracked {
        ensure!(!cached, "an untracked file has no staged diff");
        ensure!(
            repo.machine
                .measure(&repo.root, &[Path::new(path)])
                .first()
                .and_then(|v| *v)
                .is_some_and(|f| f.size <= MAX_DIFF as u64),
            "new file is unavailable or exceeds the review size limit"
        );
    }
    let mut args = vec![
        "--literal-pathspecs",
        "-c",
        "diff.autoRefreshIndex=false",
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        "--unified=3",
        "--full-index",
        "--output-indicator-new=+",
        "--output-indicator-old=-",
        "--output-indicator-context= ",
    ];
    if cached {
        args.push("--cached");
    }
    if untracked {
        args.push("--no-index");
    }
    args.push("--");
    if untracked {
        args.push("/dev/null");
    }
    args.push(path);
    let out = output_within(
        &mut repo.machine.git(&repo.root, &args, Run::default()),
        None,
        LIMIT,
    )?;
    ensure!(
        out.status.success()
            || (untracked && out.status.code() == Some(1) && out.stderr.is_empty()),
        "git diff: {}",
        String::from_utf8_lossy(&out.stderr).trim()
    );
    ensure!(
        out.stdout.len() <= MAX_DIFF,
        "diff exceeds the review size limit; review files individually"
    );
    Ok(out.stdout)
}

fn hunks(raw: &str) -> (&str, Vec<&str>) {
    let mut starts = Vec::new();
    let mut at = 0;
    for line in raw.split_inclusive('\n') {
        if line.starts_with("@@ ") {
            starts.push(at);
        }
        at += line.len();
    }
    let header = &raw[..starts.first().copied().unwrap_or(at)];
    starts.push(at);
    (
        header,
        starts
            .windows(2)
            .map(|span| &raw[span[0]..span[1]])
            .collect(),
    )
}

fn text_hunks(header: &str, n: usize) -> bool {
    n > 0
        && header.starts_with("diff --git ")
        && header
            .lines()
            .any(|l| l.starts_with("index ") && (l.ends_with(" 100644") || l.ends_with(" 100755")))
        && !header.lines().any(|l| {
            l.starts_with("old mode ")
                || l.starts_with("new mode ")
                || l.starts_with("new file mode ")
                || l.starts_with("deleted file mode ")
        })
}

pub(crate) fn preview(
    repo: &Repo,
    cached: bool,
    path: &str,
    kind: &str,
    new_files: &[String],
) -> Result<Value> {
    let folder = kind == "folder";
    let bytes = diff_bytes(repo, cached, path, kind == "untracked")?;
    let raw =
        String::from_utf8(bytes).context("non-UTF-8 diff; review and stage the whole file")?;
    let mut more = Vec::new();
    let mut omitted = 0;
    if folder {
        let dir = inside(path)?;
        let mut remaining = MAX_DIFF.saturating_sub(raw.len());
        for (i, file) in new_files.iter().enumerate() {
            ensure!(
                inside(file)?.starts_with(&dir),
                "new file is not in this folder"
            );
            if i >= MAX_NEW_FILES || remaining == 0 {
                omitted += 1;
                continue;
            }
            match diff_bytes(repo, false, file, true).and_then(|v| Ok(String::from_utf8(v)?)) {
                Ok(s) if s.len() <= remaining => {
                    remaining -= s.len();
                    more.push(s);
                }
                _ => omitted += 1,
            }
        }
        return Ok(
            json!({"header": raw, "extra": more, "omitted": omitted, "hunks": [], "partial": false}),
        );
    }
    let (header, parts) = hunks(&raw);
    let partial = kind == "modified" && text_hunks(header, parts.len());
    let hash = digest(&[raw.as_bytes()]);
    Ok(json!({"header": header, "hunks": parts, "partial": partial, "hash": hash}))
}

pub(crate) fn apply(
    repo: &Repo,
    cached: bool,
    path: &str,
    expected: &str,
    hunk: usize,
) -> Result<Value> {
    let conflicts = output_within(
        &mut repo.machine.git(
            &repo.root,
            &["ls-files", "--unmerged", "-z"],
            Run::default(),
        ),
        None,
        LIMIT,
    )?;
    ensure!(
        conflicts.status.success() && conflicts.stdout.is_empty(),
        "resolve merge conflicts first (or refresh an unavailable worktree)"
    );
    let raw = diff_bytes(repo, cached, path, false)?;
    ensure!(
        digest(&[&raw]) == expected,
        "the diff changed; review the refreshed version before staging"
    );
    let raw = String::from_utf8(raw).context("only UTF-8 text hunks can be staged")?;
    let (header, parts) = hunks(&raw);
    ensure!(
        text_hunks(header, parts.len()),
        "only ordinary modified text files support partial staging"
    );
    let chunk = parts
        .get(hunk)
        .context("the selected hunk no longer exists")?;
    let patch = format!("{header}{chunk}");
    let mut args = vec!["apply", "--cached", "--whitespace=nowarn"];
    if cached {
        args.push("--reverse");
    }
    args.push("-");
    let opts = Run {
        stdin: true,
        ..Run::default()
    };
    let out = output_within(
        &mut repo.machine.git(&repo.root, &args, opts),
        Some(patch.as_bytes()),
        LIMIT,
    )?;
    if !out.status.success() {
        bail!("git apply: {}", String::from_utf8_lossy(&out.stderr).trim());
    }
    Ok(json!({"ok": true}))
}
