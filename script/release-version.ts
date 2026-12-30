// Pure version and tag rules for script/version.ts, kept apart so they can be
// unit-tested without git, gh or a package.json.

export const Bump = {
  Major: "major",
  Minor: "minor",
  Patch: "patch",
  Prerelease: "prerelease",
} as const;
export type Bump = (typeof Bump)[keyof typeof Bump];

// Each package releases on its own: its own version, tag prefix and GitHub
// release. Core keeps the plain vX.Y.Z tags it always had.
export const ReleasePackages = {
  core: { dir: "packages/core", tagPrefix: "v" },
  "tui-test": { dir: "packages/tui-test", tagPrefix: "tui-test-v" },
} as const;
export type ReleasePackage = keyof typeof ReleasePackages;

export function isReleasePackage(name: string): name is ReleasePackage {
  return Object.hasOwn(ReleasePackages, name);
}

export function isBump(name: string): name is Bump {
  return (Object.values(Bump) as string[]).includes(name);
}

// Used when a stable version gets its first prerelease bump.
const DEFAULT_PRERELEASE_ID = "beta";

type Parsed = {
  major: number;
  minor: number;
  patch: number;
  pre: string | undefined;
};

function parse(version: string): Parsed {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(
    version.trim(),
  );
  if (!match) throw new Error(`Cannot parse semver from "${version}"`);
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4],
  };
}

// Follows `npm version`: a bump of a prerelease first releases the version it
// leads up to (0.1.0-beta.3 + patch = 0.1.0), so finishing a beta needs no
// explicit version.
export function bumpVersion(current: string, bump: Bump): string {
  const { major, minor, patch, pre } = parse(current);
  switch (bump) {
    case Bump.Major:
      return pre && minor === 0 && patch === 0
        ? `${major}.0.0`
        : `${major + 1}.0.0`;
    case Bump.Minor:
      return pre && patch === 0
        ? `${major}.${minor}.0`
        : `${major}.${minor + 1}.0`;
    case Bump.Patch:
      return pre
        ? `${major}.${minor}.${patch}`
        : `${major}.${minor}.${patch + 1}`;
    case Bump.Prerelease: {
      if (!pre) {
        return `${major}.${minor}.${patch + 1}-${DEFAULT_PRERELEASE_ID}.0`;
      }
      const parts = pre.split(".");
      const last = parts.at(-1) ?? "";
      if (/^\d+$/.test(last)) {
        parts[parts.length - 1] = String(Number(last) + 1);
      } else {
        parts.push("0");
      }
      return `${major}.${minor}.${patch}-${parts.join(".")}`;
    }
    default:
      throw new Error(`Unknown bump "${String(bump satisfies never)}"`);
  }
}

export function normalizeVersion(version: string): string {
  parse(version);
  return version.trim().replace(/^v/, "");
}

export function isPrerelease(version: string): boolean {
  return parse(version).pre !== undefined;
}

// A prerelease goes to the dist-tag named by its first identifier (beta for
// 0.1.0-beta.2), so `bun add` without a tag never picks it up over a stable
// release.
export function npmDistTag(version: string): string {
  const { pre } = parse(version);
  if (!pre) return "latest";
  const id = pre.split(".")[0] ?? "";
  return /^[A-Za-z][0-9A-Za-z-]*$/.test(id) ? id : "next";
}
