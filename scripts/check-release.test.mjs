import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRelease } from "./check-release.mjs";

function repo(t, tag = "0.6.0-beta.4") {
 const cwd = mkdtempSync(join(tmpdir(), "task-ctrl-release-"));
 t.after(() => rmSync(cwd, { recursive: true, force: true }));
 const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
 git("init", "-b", "master");
 git("config", "user.name", "Release test");
 git("config", "user.email", "release@example.invalid");
 git("config", "commit.gpgsign", "false");
 git("config", "tag.gpgsign", "false");
 writeFileSync(join(cwd, "manifest.json"), JSON.stringify({ version: tag }));
 git("add", "manifest.json"); git("commit", "-m", "fixture");
 git("tag", tag);
 return { cwd, git, tag, check: () => checkRelease(tag, "master", cwd) };
}

test("beta requires the matching published version branch and allows later branch commits", t => {
 const r = repo(t);
 assert.throws(r.check, /branch origin\/0.6.0 is missing/);
 r.git("update-ref", "refs/remotes/origin/0.7.0", "HEAD");
 assert.throws(r.check, /branch origin\/0.6.0 is missing/);
 r.git("commit", "--allow-empty", "-m", "next change");
 r.git("update-ref", "refs/remotes/origin/0.6.0", "HEAD");
 r.git("checkout", r.tag);
 assert.equal(r.check(), "0.6.0");
});

test("beta rejects feature commits even after a merge; tag the version branch merge commit", t => {
 const r = repo(t);
 r.git("checkout", "-b", "feature");
 r.git("commit", "--allow-empty", "-m", "feature change");
 r.git("tag", "-f", r.tag);
 r.git("checkout", "master");
 r.git("merge", "--no-ff", "feature", "-m", "merge feature");
 r.git("update-ref", "refs/remotes/origin/0.6.0", "HEAD");
 r.git("checkout", r.tag);
 assert.throws(r.check, /main line/);
 r.git("checkout", "master");
 r.git("tag", "-f", r.tag);
 assert.equal(r.check(), "0.6.0");
});

test("stable requires integration into master", t => {
 const r = repo(t, "0.6.0");
 r.git("update-ref", "refs/remotes/origin/master", "HEAD");
 r.git("checkout", "-b", "0.6.0");
 r.git("commit", "--allow-empty", "-m", "stable version");
 r.git("tag", "-f", r.tag);
 r.git("update-ref", "refs/remotes/origin/0.6.0", "HEAD");
 assert.throws(r.check, /main line/);
 r.git("checkout", "master");
 r.git("merge", "--ff-only", "0.6.0");
 r.git("update-ref", "refs/remotes/origin/master", "HEAD");
 assert.equal(r.check(), "master");
});

test("invalid tag syntax, version mismatch, and wrong checkout are rejected", t => {
 const r = repo(t);
 for (const tag of ["v0.6.0", "0.6.0-rc.1", "0.6.0-beta.0", "00.6.0"]) {
  assert.throws(() => checkRelease(tag, "master", r.cwd), /Expected x.y.z/);
 }
 assert.throws(() => checkRelease("0.6.0", "master", r.cwd), /does not match/);
 r.git("commit", "--allow-empty", "-m", "different checkout");
 assert.throws(r.check, /Check out the tagged commit/);
});
