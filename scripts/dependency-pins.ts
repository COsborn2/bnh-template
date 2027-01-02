/**
 * The dependency pin registry, .github/dependency-pins.yml: every hold that
 * keeps a dependency off a newer version, why, when it can go, and how.
 *
 *   bun scripts/dependency-pins.ts check
 *     Offline, in CI Lint. Every Dependabot ignore rule and root package.json
 *     override/resolution is claimed by exactly one pin, every hold a pin
 *     claims exists, and every entry is well formed.
 *
 *   bun scripts/dependency-pins.ts ready [--open-issues] [--dry-run]
 *     Evaluates each pin's `ready-when` against npm and bun.lock and reports
 *     which pins can be lifted. With --open-issues (the weekly Dependency Pins
 *     workflow) it opens one issue per pin that can be lifted and closes the
 *     issues of pins that are gone from the registry; it needs GITHUB_TOKEN
 *     and GITHUB_REPOSITORY. --dry-run prints those changes instead (and reads
 *     the existing issues only when a token is set).
 *
 * Only Bun built-ins are used, so the workflow runs it without `bun install`.
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const REGISTRY = ".github/dependency-pins.yml";
const DEPENDABOT = ".github/dependabot.yml";
const NPM_REGISTRY = "https://registry.npmjs.org";
const ISSUE_LABEL = "dependency-pin";
const ISSUE_MARKER = /<!-- dependency-pin: (\S+) (\S+) -->/;

const HOLD_KINDS = ["dependabot-ignore", "override"] as const;
type HoldKind = (typeof HOLD_KINDS)[number];

type Condition =
  | { type: "latest-satisfies"; package: string; range: string }
  | { type: "peers-accept-latest"; package: string; peers: string }
  | {
      type: "resolves-without-override";
      package: string;
      range: string;
      "single-version"?: boolean;
    };

const CONDITION_FIELDS: Record<Condition["type"], { required: string[]; optional: string[] }> = {
  "latest-satisfies": { required: ["package", "range"], optional: [] },
  "peers-accept-latest": { required: ["package", "peers"], optional: [] },
  "resolves-without-override": { required: ["package", "range"], optional: ["single-version"] },
};

interface Pin {
  id: string;
  holds: Record<HoldKind, string[]>;
  reason: string;
  readyWhen: Condition[];
  lift: string;
}

interface Evaluation {
  met: boolean;
  detail: string;
}

interface PinResult {
  pin: Pin;
  ready: boolean;
  evaluations: Evaluation[];
  error?: string;
}

// ---------------------------------------------------------------------------
// Loading and validating the registry
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

async function readText(path: string): Promise<string> {
  return Bun.file(join(ROOT, path)).text();
}

function loadRegistry(text: string, problems: string[]): Pin[] {
  let doc: unknown;
  try {
    doc = Bun.YAML.parse(text);
  } catch (error) {
    problems.push(`${REGISTRY} is not valid YAML: ${(error as Error).message}`);
    return [];
  }
  if (!isRecord(doc) || !Array.isArray(doc.pins)) {
    problems.push(`${REGISTRY} must have a top-level "pins" list.`);
    return [];
  }

  const pins: Pin[] = [];
  const ids = new Set<string>();
  doc.pins.forEach((raw: unknown, index: number) => {
    const where = isRecord(raw) && nonEmptyString(raw.id) ? `pin "${raw.id}"` : `pin #${index + 1}`;
    const fail = (message: string) => problems.push(`${REGISTRY}: ${where}: ${message}`);
    if (!isRecord(raw)) return fail("must be a mapping.");

    for (const key of Object.keys(raw)) {
      if (!["id", "holds", "reason", "ready-when", "lift"].includes(key)) fail(`unknown key "${key}".`);
    }
    if (!nonEmptyString(raw.id) || !/^[a-z0-9][a-z0-9.-]*$/.test(raw.id)) {
      return fail("needs an id of lowercase letters, digits, dots and dashes.");
    }
    if (ids.has(raw.id)) return fail("id is used by another pin.");
    ids.add(raw.id);
    if (!nonEmptyString(raw.reason)) fail("needs a reason: why the hold exists.");
    if (!nonEmptyString(raw.lift)) fail("needs lift steps: how to remove the hold.");

    const holds = { "dependabot-ignore": [], override: [] } as Record<HoldKind, string[]>;
    if (!isRecord(raw.holds)) {
      fail(`needs holds: ${HOLD_KINDS.join(" and/or ")}, each a list of package names.`);
    } else {
      for (const [kind, names] of Object.entries(raw.holds)) {
        if (!(HOLD_KINDS as readonly string[]).includes(kind)) {
          fail(`unknown hold kind "${kind}" (known: ${HOLD_KINDS.join(", ")}).`);
        } else if (!Array.isArray(names) || names.length === 0 || !names.every(nonEmptyString)) {
          fail(`holds.${kind} must be a non-empty list of package names.`);
        } else {
          holds[kind as HoldKind] = names;
        }
      }
      if (HOLD_KINDS.every((kind) => holds[kind].length === 0)) fail("claims no holds.");
    }

    const readyWhen: Condition[] = [];
    if (!Array.isArray(raw["ready-when"]) || raw["ready-when"].length === 0) {
      fail("needs at least one ready-when condition.");
    } else {
      for (const condition of raw["ready-when"]) {
        if (!isRecord(condition) || !Object.hasOwn(CONDITION_FIELDS, String(condition.type))) {
          fail(`unknown ready-when type ${JSON.stringify(isRecord(condition) ? condition.type : condition)} (known: ${Object.keys(CONDITION_FIELDS).join(", ")}).`);
          continue;
        }
        const type = condition.type as Condition["type"];
        const { required, optional } = CONDITION_FIELDS[type];
        const missing = required.filter((field) => !nonEmptyString(condition[field]));
        const unknown = Object.keys(condition).filter((field) => field !== "type" && !required.includes(field) && !optional.includes(field));
        if (missing.length) fail(`${type} needs ${missing.join(" and ")}.`);
        if (unknown.length) fail(`${type} has unknown field(s) ${unknown.join(", ")}.`);
        if ("single-version" in condition && typeof condition["single-version"] !== "boolean") {
          fail(`${type}: single-version must be true or false.`);
        }
        if (type === "resolves-without-override" && !holds.override.includes(String(condition.package))) {
          fail(`resolves-without-override names "${condition.package}", which is not one of this pin's override holds.`);
        }
        if (!missing.length && !unknown.length) readyWhen.push(condition as unknown as Condition);
      }
    }

    pins.push({ id: raw.id, holds, reason: String(raw.reason ?? ""), readyWhen, lift: String(raw.lift ?? "") });
  });
  return pins;
}

/** Every hold in the repo, keyed "<kind>:<name>", with where it lives. */
async function findHolds(problems: string[]): Promise<Map<string, string>> {
  const holds = new Map<string, string>();

  const dependabot: unknown = Bun.YAML.parse(await readText(DEPENDABOT));
  const updates = isRecord(dependabot) && Array.isArray(dependabot.updates) ? dependabot.updates : [];
  for (const update of updates) {
    if (!isRecord(update) || !Array.isArray(update.ignore)) continue;
    const scope = `${update["package-ecosystem"]} updates`;
    for (const rule of update.ignore) {
      const name = isRecord(rule) ? rule["dependency-name"] : undefined;
      if (!nonEmptyString(name)) {
        problems.push(`${DEPENDABOT}: an ignore rule in the ${scope} has no dependency-name.`);
        continue;
      }
      holds.set(`dependabot-ignore:${name}`, `${DEPENDABOT} ignores "${name}" (${scope})`);
    }
  }

  const rootPackage: unknown = JSON.parse(await readText("package.json"));
  for (const field of ["overrides", "resolutions"]) {
    const entries = isRecord(rootPackage) ? rootPackage[field] : undefined;
    if (!isRecord(entries)) continue;
    for (const name of Object.keys(entries)) {
      holds.set(`override:${name}`, `package.json ${field} "${name}"`);
    }
  }
  return holds;
}

function checkClaims(pins: Pin[], holds: Map<string, string>, problems: string[]) {
  const claimedBy = new Map<string, string[]>();
  for (const pin of pins) {
    for (const kind of HOLD_KINDS) {
      for (const name of pin.holds[kind]) {
        const key = `${kind}:${name}`;
        claimedBy.set(key, [...(claimedBy.get(key) ?? []), pin.id]);
        if (!holds.has(key)) {
          problems.push(
            `${REGISTRY}: pin "${pin.id}" claims ${kind} "${name}", which does not exist. ` +
              `If the hold was lifted, delete it from the pin (and the pin once it claims nothing).`,
          );
        }
      }
    }
  }
  for (const [key, where] of holds) {
    const owners = claimedBy.get(key) ?? [];
    if (owners.length === 0) {
      problems.push(
        `${where}, but no pin in ${REGISTRY} claims it. ` +
          `Add one with its reason, a ready-when condition and lift steps.`,
      );
    } else if (owners.length > 1) {
      problems.push(`${where} is claimed by several pins (${owners.join(", ")}); keep it in one.`);
    }
  }
}

async function loadAndCheck(): Promise<{ pins: Pin[]; problems: string[] }> {
  const problems: string[] = [];
  const pins = loadRegistry(await readText(REGISTRY), problems);
  checkClaims(pins, await findHolds(problems), problems);
  return { pins, problems };
}

// ---------------------------------------------------------------------------
// Evaluating ready-when
// ---------------------------------------------------------------------------

interface Manifest {
  version: string;
  peerDependencies?: Record<string, string>;
}

interface Packument {
  "dist-tags"?: Record<string, string>;
  versions?: Record<string, Manifest>;
}

const packuments = new Map<string, Promise<Packument>>();

async function npmLatest(name: string): Promise<Manifest> {
  if (!packuments.has(name)) {
    packuments.set(
      name,
      fetch(`${NPM_REGISTRY}/${name.replace("/", "%2f")}`, {
        // The abbreviated document: versions with their dependency fields only.
        headers: { accept: "application/vnd.npm.install-v1+json" },
      }).then((response) => {
        if (!response.ok) throw new Error(`npm registry answered ${response.status} for ${name}`);
        return response.json() as Promise<Packument>;
      }),
    );
  }
  const packument = await packuments.get(name)!;
  const latest = packument["dist-tags"]?.latest;
  const manifest = latest ? packument.versions?.[latest] : undefined;
  if (!latest || !manifest) throw new Error(`npm has no latest version of ${name}`);
  return { ...manifest, version: latest };
}

/** Re-resolves bun.lock in a scratch copy of the workspace manifests, without the override. */
async function versionsWithoutOverride(name: string): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), "dependency-pins-"));
  try {
    const rootPackage = JSON.parse(await readText("package.json"));
    for (const field of ["overrides", "resolutions"]) {
      if (!isRecord(rootPackage[field])) continue;
      delete rootPackage[field][name];
      if (Object.keys(rootPackage[field]).length === 0) delete rootPackage[field];
    }
    await Bun.write(join(dir, "package.json"), `${JSON.stringify(rootPackage, null, 2)}\n`);
    for (const file of ["bun.lock", "bunfig.toml", ".npmrc"]) {
      if (existsSync(join(ROOT, file))) await Bun.write(join(dir, file), Bun.file(join(ROOT, file)));
    }
    const workspaces: unknown = Array.isArray(rootPackage.workspaces)
      ? rootPackage.workspaces
      : rootPackage.workspaces?.packages;
    for (const pattern of Array.isArray(workspaces) ? workspaces : []) {
      for await (const manifest of new Bun.Glob(`${pattern}/package.json`).scan({ cwd: ROOT })) {
        mkdirSync(join(dir, dirname(manifest)), { recursive: true });
        await Bun.write(join(dir, manifest), Bun.file(join(ROOT, manifest)));
      }
    }

    const install = Bun.spawn(
      [process.execPath, "install", "--lockfile-only", "--ignore-scripts", "--no-progress", "--no-summary"],
      { cwd: dir, stdout: "pipe", stderr: "pipe" },
    );
    const [exitCode, stderr] = await Promise.all([install.exited, new Response(install.stderr).text()]);
    if (exitCode !== 0) throw new Error(`bun install --lockfile-only failed:\n${stderr.trim()}`);

    const lock = Bun.JSONC.parse(await Bun.file(join(dir, "bun.lock")).text()) as {
      packages?: Record<string, unknown[]>;
    };
    const versions = new Set<string>();
    for (const entry of Object.values(lock.packages ?? {})) {
      const id = String(entry[0]);
      const at = id.lastIndexOf("@");
      if (at > 0 && id.slice(0, at) === name) versions.add(id.slice(at + 1));
    }
    return [...versions].sort((a, b) => Bun.semver.order(a, b));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function evaluate(condition: Condition): Promise<Evaluation> {
  switch (condition.type) {
    case "latest-satisfies": {
      const { version } = await npmLatest(condition.package);
      const met = Bun.semver.satisfies(version, condition.range);
      return { met, detail: `${condition.package} latest is ${version} (${met ? "in" : "outside"} ${condition.range})` };
    }

    case "peers-accept-latest": {
      const manifest = await npmLatest(condition.package);
      const glob = new Bun.Glob(condition.peers);
      const peers = await Promise.all(
        Object.entries(manifest.peerDependencies ?? {})
          .filter(([peer]) => glob.match(peer))
          .map(async ([peer, range]) => {
            const { version } = await npmLatest(peer);
            return { peer, range, version, accepted: Bun.semver.satisfies(version, range) };
          }),
      );
      const rejected = peers.filter((peer) => !peer.accepted);
      const subject = `${condition.package} ${manifest.version}`;
      if (rejected.length > 0) {
        const list = rejected.map(({ peer, version, range }) => `${peer} ${version} (wants ${range})`);
        return { met: false, detail: `${subject} rejects the latest ${list.join(", ")}` };
      }
      return {
        met: true,
        detail: peers.length
          ? `${subject} accepts the latest ${peers.map(({ peer, version }) => `${peer} ${version}`).join(", ")}`
          : `${subject} declares no ${condition.peers} peers`,
      };
    }

    case "resolves-without-override": {
      const versions = await versionsWithoutOverride(condition.package);
      if (versions.length === 0) {
        return { met: true, detail: `without the override, nothing depends on ${condition.package}` };
      }
      const outside = versions.filter((version) => !Bun.semver.satisfies(version, condition.range));
      const single = !condition["single-version"] || versions.length === 1;
      const wants = `${condition["single-version"] ? "one version" : "versions"} in ${condition.range}`;
      return {
        met: outside.length === 0 && single,
        detail: `without the override, ${condition.package} resolves to ${versions.join(", ")} (wants ${wants})`,
      };
    }
  }
}

async function evaluatePin(pin: Pin): Promise<PinResult> {
  try {
    const evaluations = await Promise.all(pin.readyWhen.map(evaluate));
    return { pin, ready: evaluations.every((evaluation) => evaluation.met), evaluations };
  } catch (error) {
    return { pin, ready: false, evaluations: [], error: (error as Error).message };
  }
}

// ---------------------------------------------------------------------------
// Issues
// ---------------------------------------------------------------------------

/** Changes when ready-when changes, so a tightened condition gets a new issue. */
function fingerprint(pin: Pin): string {
  const canonical = JSON.stringify(pin.readyWhen.map((condition) =>
    Object.fromEntries(Object.entries(condition).sort(([a], [b]) => a.localeCompare(b))),
  ));
  return new Bun.CryptoHasher("sha256").update(canonical).digest("hex").slice(0, 12);
}

function issueTitle(pin: Pin): string {
  return `Dependency pin ready to lift: ${pin.id}`;
}

function issueBody({ pin, evaluations }: PinResult): string {
  const holds = HOLD_KINDS.flatMap((kind) => pin.holds[kind].map((name) => `- ${kind} \`${name}\``));
  return [
    `The \`${pin.id}\` pin in \`${REGISTRY}\` can be lifted: all of its \`ready-when\` conditions hold.`,
    "",
    "### What it holds",
    ...holds,
    "",
    "### Why it was pinned",
    pin.reason.trim(),
    "",
    "### Now true",
    ...evaluations.map((evaluation) => `- ${evaluation.detail}`),
    "",
    "### How to lift it",
    pin.lift.trim(),
    "",
    `Delete the pin from \`${REGISTRY}\` in the same PR (CI checks that the registry matches the holds) and close this issue from it.`,
    "",
    `To keep the pin for now, say why in its \`reason\` and tighten its \`ready-when\`; a new issue is opened once the new condition holds. Closing this issue without changing the registry silences it.`,
    "",
    `<!-- dependency-pin: ${pin.id} ${fingerprint(pin)} -->`,
  ].join("\n");
}

interface Issue {
  number: number;
  state: "open" | "closed";
  body?: string | null;
  html_url: string;
  pull_request?: unknown;
}

class GitHub {
  constructor(
    private readonly api: string,
    private readonly repo: string,
    private readonly token: string,
  ) {}

  async request<T>(method: string, path: string, body?: unknown, allow404 = false): Promise<T | null> {
    const response = await fetch(`${this.api}/repos/${this.repo}${path}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${this.token}`,
        "x-github-api-version": "2022-11-28",
        "user-agent": "dependency-pins",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (allow404 && response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`GitHub ${method} ${path} answered ${response.status}: ${await response.text()}`);
    }
    return response.status === 204 ? null : ((await response.json()) as T);
  }

  async labelledIssues(): Promise<Issue[]> {
    const issues: Issue[] = [];
    for (let page = 1; ; page++) {
      const batch = (await this.request<Issue[]>(
        "GET",
        `/issues?labels=${ISSUE_LABEL}&state=all&per_page=100&page=${page}`,
      ))!;
      issues.push(...batch.filter((issue) => !issue.pull_request));
      if (batch.length < 100) return issues;
    }
  }
}

async function syncIssues(results: PinResult[], dryRun: boolean): Promise<boolean> {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const api = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const ready = results.filter((result) => result.ready);

  if (!token || !repo) {
    if (!dryRun) {
      console.error("--open-issues needs GITHUB_TOKEN and GITHUB_REPOSITORY.");
      return false;
    }
    for (const result of ready) {
      console.log(`[dry run] would open "${issueTitle(result.pin)}" unless one exists (no GITHUB_TOKEN to check)`);
    }
    return true;
  }

  const github = new GitHub(api, repo, token);
  const write = async (what: string, method: string, path: string, body: unknown) => {
    if (dryRun) {
      console.log(`[dry run] would ${what}`);
      return null;
    }
    const result = await github.request<{ html_url?: string }>(method, path, body);
    console.log(`${what[0].toUpperCase()}${what.slice(1)}${result?.html_url ? `: ${result.html_url}` : ""}`);
    return result;
  };

  const issues = (await github.labelledIssues()).map((issue) => {
    const marker = ISSUE_MARKER.exec(issue.body ?? "");
    return { ...issue, pinId: marker?.[1], fingerprint: marker?.[2] };
  });

  if (ready.length > 0 && !(await github.request("GET", `/labels/${ISSUE_LABEL}`, undefined, true))) {
    await write(`create the ${ISSUE_LABEL} label`, "POST", "/labels", {
      name: ISSUE_LABEL,
      color: "c5def5",
      description: `A pin in ${REGISTRY} can be lifted`,
    });
  }

  for (const result of ready) {
    const { pin } = result;
    // One open issue per pin; a closed one stays closed until ready-when changes.
    const filed =
      issues.find((issue) => issue.pinId === pin.id && issue.state === "open") ??
      issues.find((issue) => issue.pinId === pin.id && issue.fingerprint === fingerprint(pin));
    if (filed) {
      console.log(`${pin.id}: already filed as #${filed.number} (${filed.state})`);
      continue;
    }
    await write(`open "${issueTitle(pin)}"`, "POST", "/issues", {
      title: issueTitle(pin),
      body: issueBody(result),
      labels: [ISSUE_LABEL],
    });
  }

  const registered = new Set(results.map((result) => result.pin.id));
  for (const issue of issues) {
    if (issue.state !== "open" || !issue.pinId || registered.has(issue.pinId)) continue;
    await write(`comment on #${issue.number}`, "POST", `/issues/${issue.number}/comments`, {
      body: `The \`${issue.pinId}\` pin is no longer in \`${REGISTRY}\`, so it has been lifted. Closing.`,
    });
    await write(`close #${issue.number} (${issue.pinId} was lifted)`, "PATCH", `/issues/${issue.number}`, {
      state: "closed",
      state_reason: "completed",
    });
  }
  return true;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function writeStepSummary(results: PinResult[]) {
  const path = process.env.GITHUB_STEP_SUMMARY;
  if (!path) return;
  const cell = (text: string) => text.replaceAll("|", "\\|").replaceAll("\n", " ");
  const rows = results.map(({ pin, ready, evaluations, error }) => {
    const status = error ? "error" : ready ? "**ready to lift**" : "not yet";
    const detail = error ?? evaluations.map((evaluation) => evaluation.detail).join("; ");
    return `| \`${pin.id}\` | ${status} | ${cell(detail)} |`;
  });
  const summary = ["## Dependency pins", "", "| Pin | Status | Detail |", "| --- | --- | --- |", ...rows, ""];
  await Bun.write(path, `${await Bun.file(path).text().catch(() => "")}${summary.join("\n")}\n`);
}

async function main(): Promise<number> {
  const [mode, ...flags] = process.argv.slice(2);
  const known = mode === "check" ? [] : ["--open-issues", "--dry-run"];
  const unknownFlags = flags.filter((flag) => !known.includes(flag));
  const dryRunAlone = flags.includes("--dry-run") && !flags.includes("--open-issues");
  if ((mode !== "check" && mode !== "ready") || unknownFlags.length > 0 || dryRunAlone) {
    console.error("Usage: bun scripts/dependency-pins.ts check | ready [--open-issues] [--dry-run]");
    return 2;
  }

  const { pins, problems } = await loadAndCheck();
  if (problems.length > 0) {
    for (const problem of problems) console.error(`✗ ${problem}`);
    return 1;
  }
  if (mode === "check") {
    const holdCount = pins.reduce((sum, pin) => sum + HOLD_KINDS.reduce((n, kind) => n + pin.holds[kind].length, 0), 0);
    console.log(`Dependency pin registry check passed (${pins.length} pins, ${holdCount} holds).`);
    return 0;
  }

  const results = await Promise.all(pins.map(evaluatePin));
  for (const { pin, ready, evaluations, error } of results) {
    console.log(`${pin.id}: ${error ? "could not be evaluated" : ready ? "ready to lift" : "not ready"}`);
    if (error) console.log(`  ! ${error.replaceAll("\n", "\n    ")}`);
    for (const evaluation of evaluations) console.log(`  ${evaluation.met ? "✓" : "✗"} ${evaluation.detail}`);
  }
  await writeStepSummary(results);

  let ok = results.every((result) => !result.error);
  if (flags.includes("--open-issues")) {
    try {
      ok = (await syncIssues(results, flags.includes("--dry-run"))) && ok;
    } catch (error) {
      console.error((error as Error).message);
      ok = false;
    }
  }
  return ok ? 0 : 1;
}

process.exit(await main());
