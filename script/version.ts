#!/usr/bin/env bun

// Release prep for one package of this repo: bump its package.json, commit,
// tag, push, and create a draft GitHub release with generated notes. The
// release workflow then runs `bun publish` from the tag and un-drafts the
// release.
//
// Inputs (env, set from workflow_dispatch):
//   RELEASE_PACKAGE  - a key of ReleasePackages (default "core")
//   RELEASE_BUMP     - "major" | "minor" | "patch" | "prerelease" (default "patch")
//   RELEASE_VERSION  - explicit version override (wins over the bump)
//
// Outputs (GITHUB_OUTPUT): version, tag, dir, npm_tag, prerelease,
// github_latest.
import path from "path";
import { $ } from "bun";
import { appendFile } from "fs/promises";
import { fileURLToPath } from "url";
import {
  Bump,
  bumpVersion,
  isBump,
  isPrerelease,
  isReleasePackage,
  normalizeVersion,
  npmDistTag,
  ReleasePackages,
} from "./release-version";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);

const packageName = process.env.RELEASE_PACKAGE?.trim() || "core";
if (!isReleasePackage(packageName)) {
  throw new Error(
    `Unknown RELEASE_PACKAGE "${packageName}"; expected one of ${Object.keys(ReleasePackages).join(", ")}`,
  );
}
const release = ReleasePackages[packageName];

const bumpInput = process.env.RELEASE_BUMP?.trim() || Bump.Patch;
if (!isBump(bumpInput)) {
  throw new Error(`Unknown RELEASE_BUMP "${bumpInput}"`);
}

const pkgPath = path.join(root, release.dir, "package.json");
const pkg = await Bun.file(pkgPath).json();

const override = process.env.RELEASE_VERSION?.trim();
const version = override
  ? normalizeVersion(override)
  : bumpVersion(pkg.version, bumpInput);
const tag = `${release.tagPrefix}${version}`;
const prerelease = isPrerelease(version);
// The repo's "Latest" GitHub release stays on the framework, the package most
// people come for.
const githubLatest = packageName === "core" && !prerelease;

console.log(`Releasing ${pkg.name} ${pkg.version} -> ${version} (tag ${tag})`);

// Notes start at this package's previous tag, not at whichever package
// released last.
const previousTag = (
  await $`git describe --tags --abbrev=0 --match ${`${release.tagPrefix}[0-9]*`}`
    .nothrow()
    .quiet()
    .text()
).trim();

// An override equal to the current version (e.g. the very first publish) has
// nothing to commit; tag the current HEAD as-is.
if (version !== pkg.version) {
  pkg.version = version;
  await Bun.write(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  await $`git add ${pkgPath}`;
  await $`git commit -m ${`chore: release ${tag}`}`;
}

await $`git tag ${tag}`;
await $`git push origin HEAD ${tag}`;

const sha = (await $`git rev-parse HEAD`.text()).trim();

const releaseFlags = [
  ...(previousTag ? ["--notes-start-tag", previousTag] : []),
  ...(prerelease ? ["--prerelease"] : []),
  `--latest=${githubLatest}`,
];
await $`gh release create ${tag} -d --target ${sha} --title ${tag} --generate-notes ${releaseFlags}`;

const output = [
  `version=${version}`,
  `tag=${tag}`,
  `dir=${release.dir}`,
  `npm_tag=${npmDistTag(version)}`,
  `prerelease=${prerelease}`,
  `github_latest=${githubLatest}`,
];
console.log(output.join("\n"));

if (process.env.GITHUB_OUTPUT) {
  await appendFile(process.env.GITHUB_OUTPUT, output.join("\n") + "\n");
}
