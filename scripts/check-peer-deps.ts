/**
 * Two peer-dependency checks, run in CI after `bun install --frozen-lockfile`:
 *
 * 1. Every peerDependency of a workspace package is explicitly listed in the
 *    consuming app's own dependencies. This catches the class of bug where
 *    Bun's workspace resolution masks a missing dependency that breaks in
 *    production builds.
 *
 * 2. Every installed package gets peers inside the ranges it declares. Bun
 *    does not enforce peer ranges: it links whatever version is installed,
 *    so a bump of one side of a pair (hono 5 under an adapter that supports
 *    hono 4, OpenTelemetry's api 1.10 under an SDK that supports <1.10)
 *    installs cleanly and runs an untested combination — a half-done
 *    upgrade. This walks the installed tree from every workspace, resolving
 *    each peer the way the runtime does, and fails on any version outside
 *    the declared range and on any missing required peer.
 *
 * Run: bun scripts/check-peer-deps.ts
 */

import { existsSync, readFileSync, readdirSync, realpathSync } from "fs";
import { dirname, join, relative } from "path";

const repoRoot = join(import.meta.dirname!, "..");
const appsDir = join(repoRoot, "apps");
const packagesDir = join(repoRoot, "packages");

let failed = false;

// ---------------------------------------------------------------------------
// 1. Apps list the peers of the workspace packages they use
// ---------------------------------------------------------------------------

for (const appName of readdirSync(appsDir)) {
  const appPkgPath = join(appsDir, appName, "package.json");
  if (!existsSync(appPkgPath)) continue;

  const appPkg = JSON.parse(readFileSync(appPkgPath, "utf-8"));
  const appDeps = {
    ...appPkg.dependencies,
    ...appPkg.devDependencies,
  };

  for (const dep of Object.keys(appPkg.dependencies ?? {})) {
    if (!dep.startsWith("@app/")) continue;

    const pkgName = dep.replace("@app/", "");
    const pkgPath = join(packagesDir, pkgName, "package.json");
    if (!existsSync(pkgPath)) continue;

    const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
    const peerDeps = pkg.peerDependencies ?? {};
    const peerDepsMeta = pkg.peerDependenciesMeta ?? {};

    for (const peer of Object.keys(peerDeps)) {
      if (peerDepsMeta[peer]?.optional) continue;

      if (!appDeps[peer]) {
        console.error(
          `${appPkg.name}: missing "${peer}" (peerDependency of ${dep})`
        );
        failed = true;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Installed packages get peers inside their declared ranges
// ---------------------------------------------------------------------------

/**
 * Deliberately accepted mismatches, keyed `"<package>><peer>"`: the peer
 * versions accepted beyond the declared range, and why they are safe. Prefer
 * pinning the peer back inside the range (and a Dependabot ignore rule to keep
 * it there) over adding an entry.
 */
const ESLINT_10 = {
  versions: "^10.0.0",
  reason:
    "eslint-config-next supports ESLint 10 and loads this plugin with it; " +
    "the plugin has not widened its peer range yet",
};
const ACCEPTED_PEER_MISMATCHES: Record<
  string,
  { versions: string; reason: string }
> = {
  "eslint-plugin-import>eslint": ESLINT_10,
  "eslint-plugin-jsx-a11y>eslint": ESLINT_10,
  "eslint-plugin-react>eslint": ESLINT_10,
};

interface PackageJson {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

function readPackageJson(dir: string): PackageJson {
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf-8"));
}

/** Node's lookup: the nearest node_modules/<name> walking up from `fromDir`.
 *  Works for both Bun's isolated store and a hoisted layout. */
function resolvePackageDir(name: string, fromDir: string): string | null {
  let dir = fromDir;
  for (;;) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) {
      return realpathSync(candidate);
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Ranges that are not semver (workspace:, npm:, file:, link:, git URLs). */
function isSemverRange(range: string): boolean {
  return !range.includes(":") && !range.includes("/");
}

const workspaceDirs = [
  repoRoot,
  ...[appsDir, packagesDir].flatMap((parent) =>
    readdirSync(parent)
      .map((name) => join(parent, name))
      .filter((dir) => existsSync(join(dir, "package.json"))),
  ),
].map((dir) => realpathSync(dir));
const workspaceDirSet = new Set(workspaceDirs);

const visited = new Set<string>();
const mismatches = new Map<string, string>();
const acceptedInUse = new Set<string>();

for (const workspaceDir of workspaceDirs) {
  const workspace = readPackageJson(workspaceDir);
  const via = relative(repoRoot, workspaceDir) || "(root)";
  const queue: string[] = [];
  const enqueue = (names: Iterable<string>, fromDir: string) => {
    for (const name of names) {
      const dir = resolvePackageDir(name, fromDir);
      // Uninstalled optional and platform-specific packages resolve to null.
      if (dir && !workspaceDirSet.has(dir) && !visited.has(dir)) {
        visited.add(dir);
        queue.push(dir);
      }
    }
  };

  enqueue(
    Object.keys({
      ...workspace.dependencies,
      ...workspace.devDependencies,
      ...workspace.optionalDependencies,
    }),
    workspaceDir,
  );

  while (queue.length > 0) {
    const dir = queue.pop()!;
    const pkg = readPackageJson(dir);
    const peers = pkg.peerDependencies ?? {};

    for (const [peer, range] of Object.entries(peers)) {
      const optional = pkg.peerDependenciesMeta?.[peer]?.optional === true;
      const peerDir = resolvePackageDir(peer, dir);
      const key = `${pkg.name}>${peer}`;

      if (!peerDir) {
        if (!optional) {
          mismatches.set(
            `${key}@missing`,
            `${pkg.name}@${pkg.version} needs ${peer} ${range} but it is not installed (via ${via})`,
          );
        }
        continue;
      }

      const got = readPackageJson(peerDir).version;
      if (
        isSemverRange(range) &&
        !Bun.semver.satisfies(got, range)
      ) {
        const accepted = ACCEPTED_PEER_MISMATCHES[key];
        if (accepted && Bun.semver.satisfies(got, accepted.versions)) {
          acceptedInUse.add(key);
          continue;
        }
        mismatches.set(
          `${key}@${got}`,
          `${pkg.name}@${pkg.version} supports ${peer} ${range} but gets ${got} (via ${via})`,
        );
      }
    }

    enqueue(
      Object.keys({
        ...pkg.dependencies,
        ...pkg.optionalDependencies,
        ...peers,
      }),
      dir,
    );
  }
}

if (mismatches.size > 0) {
  console.error(
    "Installed packages with peers outside their declared ranges:\n",
  );
  for (const line of [...mismatches.values()].sort()) {
    console.error(`  ${line}`);
  }
  console.error(
    "\nUpgrade the package and its peers together, or pin the peer back " +
      "inside the range (with a Dependabot ignore rule in " +
      ".github/dependabot.yml so the next update doesn't undo it, " +
      "registered in .github/dependency-pins.yml with when it can go).",
  );
  failed = true;
}

for (const [key, { versions, reason }] of Object.entries(
  ACCEPTED_PEER_MISMATCHES,
)) {
  console.log(
    acceptedInUse.has(key)
      ? `Accepted peer mismatch ${key} ${versions}: ${reason}.`
      : `Accepted peer mismatch ${key} no longer occurs; delete its entry.`,
  );
}

if (failed) {
  console.error("\nPeer dependency check failed.");
  process.exit(1);
} else {
  console.log(
    `Peer dependency check passed (${visited.size} installed packages).`,
  );
}
