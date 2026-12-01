import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** Remote branch refs must be fetched before checking a release. */
export function checkRelease(tag, primaryBranch, cwd = process.cwd()) {
 const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.[1-9]\d*)?$/.exec(tag);
 if (!match) throw new Error("Expected x.y.z or x.y.z-beta.N (N starts at 1), without a v prefix.");
 if (!primaryBranch) throw new Error("The repository primary branch is required.");
 const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
 const version = JSON.parse(readFileSync(resolve(cwd, "manifest.json"), "utf8")).version;
 if (tag !== version) throw new Error(`Tag ${tag} does not match manifest version ${version}.`);
 const branch = tag.includes("-beta.") ? match.slice(1, 4).join(".") : primaryBranch;
 const commit = git("rev-parse", `refs/tags/${tag}^{commit}`);
 if (commit !== git("rev-parse", "HEAD")) throw new Error("Check out the tagged commit before checking a release.");
 const ref = `refs/remotes/origin/${branch}`;
 let history;
 try { history = git("rev-list", "--first-parent", ref).split(/\r?\n/); }
 catch { throw new Error(`Required release branch origin/${branch} is missing. Push it before the tag.`); }
 if (!history.includes(commit)) {
  throw new Error(`Tag ${tag} must point to a commit on origin/${branch}'s main line. Merge into ${branch}, then tag that branch's commit.`);
 }
 return branch;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 try {
  const branch = checkRelease(process.argv[2], process.argv[3]);
  console.log(`Release tag is valid on origin/${branch}.`);
 } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
 }
}
