import { describe, expect, test } from "bun:test";
import {
  bumpVersion,
  isPrerelease,
  normalizeVersion,
  npmDistTag,
} from "./release-version";

describe("bumpVersion", () => {
  test.each([
    ["0.10.1", "patch", "0.10.2"],
    ["0.10.1", "minor", "0.11.0"],
    ["0.10.1", "major", "1.0.0"],
    ["0.10.1", "prerelease", "0.10.2-beta.0"],
    ["0.1.0-beta.0", "prerelease", "0.1.0-beta.1"],
    ["0.1.0-beta.9", "prerelease", "0.1.0-beta.10"],
    ["0.1.0-rc", "prerelease", "0.1.0-rc.0"],
    ["0.1.0-beta.3", "patch", "0.1.0"],
    ["0.1.0-beta.3", "minor", "0.1.0"],
    ["0.1.0-beta.3", "major", "1.0.0"],
    ["0.1.2-beta.3", "minor", "0.2.0"],
    ["1.0.0-beta.0", "major", "1.0.0"],
    ["v2.3.4", "patch", "2.3.5"],
  ] as const)("%s + %s = %s", (current, bump, expected) => {
    expect(bumpVersion(current, bump)).toBe(expected);
  });

  test("rejects a version that is not semver", () => {
    expect(() => bumpVersion("1.2", "patch")).toThrow("Cannot parse semver");
  });
});

describe("npmDistTag", () => {
  test.each([
    ["0.10.1", "latest"],
    ["0.1.0-beta.1", "beta"],
    ["1.0.0-rc.2", "rc"],
    ["1.0.0-0", "next"],
  ])("%s publishes as %s", (version, tag) => {
    expect(npmDistTag(version)).toBe(tag);
  });
});

test("isPrerelease", () => {
  expect(isPrerelease("0.1.0-beta.0")).toBe(true);
  expect(isPrerelease("0.1.0")).toBe(false);
});

test("normalizeVersion strips a leading v and rejects junk", () => {
  expect(normalizeVersion(" v0.1.0-beta.1 ")).toBe("0.1.0-beta.1");
  expect(() => normalizeVersion("latest")).toThrow("Cannot parse semver");
});
