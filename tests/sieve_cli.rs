use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Output},
};

struct Fixture {
    root: PathBuf,
    work: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!(
            "sieve-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        fs::create_dir(&root).unwrap();
        let work = root.join("work");
        let fixture = Self { root, work };
        fixture.git_at(&fixture.root, &["init", "-b", "main", "base"]);
        let base = fixture.root.join("base");
        fixture.git_at(&base, &["config", "user.name", "Test"]);
        fixture.git_at(&base, &["config", "user.email", "test@example.invalid"]);
        fs::create_dir(base.join("src")).unwrap();
        fs::write(
            base.join("src/[sample].txt"),
            (1..=60).map(|i| format!("{i}\n")).collect::<String>(),
        )
        .unwrap();
        fs::write(base.join("src/delete.txt"), "old\n").unwrap();
        fixture.git_at(&base, &["add", "."]);
        fixture.git_at(&base, &["commit", "-m", "base"]);
        fixture.git_at(
            &base,
            &[
                "worktree",
                "add",
                "-b",
                "review",
                fixture.work.to_str().unwrap(),
            ],
        );
        fixture
    }

    fn git_at(&self, cwd: &Path, args: &[&str]) -> String {
        let out = Command::new("git")
            .args(args)
            .current_dir(cwd)
            .output()
            .unwrap();
        assert!(out.status.success(), "{args:?}: {:?}", out);
        String::from_utf8(out.stdout).unwrap()
    }
    fn git(&self, args: &[&str]) -> String {
        self.git_at(&self.work, args)
    }
    fn cli(&self, op: &str, args: &[&str]) -> Output {
        Command::new(env!("CARGO_BIN_EXE_herdr-gitview"))
            .args(["json", op, "--repo", self.work.to_str().unwrap()])
            .args(args)
            .env("GITVIEW_HOST", "app")
            .env("GITVIEW_CONFIG_DIR", self.root.join("config"))
            .output()
            .unwrap()
    }
    fn ok(&self, op: &str, args: &[&str]) -> Value {
        let out = self.cli(op, args);
        assert!(
            out.status.success(),
            "{op}: {:?}: {}",
            out,
            String::from_utf8_lossy(&out.stdout)
        );
        serde_json::from_slice(&out.stdout).unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

const PATH: &str = "src/[sample].txt";

#[test]
fn stage_and_unstage_only_the_approved_hunk_and_fail_closed_on_stale_diff() {
    let f = Fixture::new();
    let base = fs::read_to_string(f.work.join(PATH)).unwrap();
    let work = base
        .replace("\n2\n", "\napproved\n")
        .replace("\n50\n", "\nrejected\n");
    fs::write(f.work.join(PATH), &work).unwrap();
    let p = f.ok("sieve-diff", &["--path", PATH, "--kind", "modified"]);
    assert_eq!(p["partial"], true);
    assert_eq!(p["hunks"].as_array().unwrap().len(), 2);
    let hash = p["hash"].as_str().unwrap();
    fs::write(
        f.work.join(PATH),
        work.replace("approved", "new agent edit"),
    )
    .unwrap();
    let stale = f.cli(
        "sieve-hunk",
        &["--path", PATH, "--hash", hash, "--hunk", "0"],
    );
    assert!(!stale.status.success());
    assert!(String::from_utf8_lossy(&stale.stdout).contains("diff changed"));
    assert!(f.git(&["diff", "--cached"]).is_empty());
    fs::write(f.work.join(PATH), &work).unwrap();
    f.ok(
        "sieve-hunk",
        &["--path", PATH, "--hash", hash, "--hunk", "0"],
    );
    assert!(f.git(&["diff", "--cached"]).contains("+approved"));
    assert!(!f.git(&["diff", "--cached"]).contains("+rejected"));
    assert!(f.git(&["diff"]).contains("+rejected"));
    assert_eq!(fs::read_to_string(f.work.join(PATH)).unwrap(), work);
    let p = f.ok(
        "sieve-diff",
        &["--cached", "--path", PATH, "--kind", "modified"],
    );
    f.ok(
        "sieve-hunk",
        &[
            "--cached",
            "--path",
            PATH,
            "--hash",
            p["hash"].as_str().unwrap(),
            "--hunk",
            "0",
        ],
    );
    assert!(f.git(&["diff", "--cached"]).is_empty());
}

#[test]
fn folder_includes_new_and_deleted_files_and_never_commits_unstaged_work() {
    let f = Fixture::new();
    fs::write(f.work.join("src/new.txt"), "new file content\n").unwrap();
    fs::remove_file(f.work.join("src/delete.txt")).unwrap();
    fs::write(f.work.join("outside.txt"), "not approved\n").unwrap();
    let p = f.ok(
        "sieve-diff",
        &["--path", "src/", "--kind", "folder", "--", "src/new.txt"],
    );
    assert!(p["header"].as_str().unwrap().contains("-old"));
    assert!(
        p["extra"][0]
            .as_str()
            .unwrap()
            .contains("+new file content")
    );
    let empty = f.cli("sieve-commit", &["--", "must not commit"]);
    assert!(!empty.status.success());
    assert!(f.git(&["diff", "--cached"]).is_empty());
    f.ok(
        "stage",
        &[
            "--section",
            "changes",
            "--",
            "src/new.txt",
            "src/delete.txt",
        ],
    );
    f.ok("sieve-commit", &["--", "approved only"]);
    assert_eq!(f.git(&["status", "--short"]), "?? outside.txt\n");
    assert!(f.git(&["show", "--format="]).contains("+new file content"));
    assert!(!f.git(&["show", "--format="]).contains("not approved"));
}

#[test]
fn remote_transport_sends_the_patch_as_stdin_not_as_shell_text() {
    use std::os::unix::fs::PermissionsExt;
    let f = Fixture::new();
    let hc = f.root.join("fake-hc");
    let log = f.root.join("hc.log");
    fs::write(
        &hc,
        r#"#!/bin/sh
set -eu
test "$1" = exec && test "$2" = --on && test "$3" = vps && test "$4" = --cwd
cd "$5"
shift 5
test "$1" = --timeout
shift 2
if [ "$1" = -i ]; then
    printf 'stdin\n' >> "$SIEVE_HC_LOG"
    shift
fi
test "$1" = --
shift
exec "$@"
"#,
    )
    .unwrap();
    fs::set_permissions(&hc, fs::Permissions::from_mode(0o700)).unwrap();
    let work = fs::read_to_string(f.work.join(PATH))
        .unwrap()
        .replace("\n2\n", "\nremote approved\n");
    fs::write(f.work.join(PATH), work).unwrap();
    let run = |op: &str, argv: &[&str]| -> Value {
        let out = Command::new(env!("CARGO_BIN_EXE_herdr-gitview"))
            .args([
                "json",
                op,
                "--repo",
                f.work.to_str().unwrap(),
                "--root",
                "--on",
                "vps",
            ])
            .args(argv)
            .env("GITVIEW_HC", &hc)
            .env("SIEVE_HC_LOG", &log)
            .env("GITVIEW_HOST", "app")
            .env("GITVIEW_CONFIG_DIR", f.root.join("config"))
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{:?} {}",
            out,
            String::from_utf8_lossy(&out.stdout)
        );
        serde_json::from_slice(&out.stdout).unwrap()
    };
    let p = run("sieve-diff", &["--path", PATH, "--kind", "modified"]);
    run(
        "sieve-hunk",
        &[
            "--path",
            PATH,
            "--hash",
            p["hash"].as_str().unwrap(),
            "--hunk",
            "0",
        ],
    );
    assert_eq!(fs::read_to_string(log).unwrap(), "stdin\n");
    assert!(f.git(&["diff", "--cached"]).contains("+remote approved"));
}
