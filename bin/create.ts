#!/usr/bin/env bun

import { existsSync } from "fs";
import { cp, readdir, readFile, writeFile } from "fs/promises";
import { resolve, basename, join, relative } from "path";
import { $ } from "bun";

// --- Derivation ---

function toDisplayName(name: string): string {
  return name
    .split(/[-_]/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");
}

function toDbName(name: string): string {
  return name.replace(/-/g, "_").toLowerCase();
}

// --- Arg Parsing ---

const PROJECT_NAME_RE = /^[a-z][a-z0-9-_]*$/;

function parseArgs(): { projectName: string; dest: string } {
  const args = process.argv.slice(2);

  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
    console.log("Usage: bun create bnh <project-name>");
    console.log("");
    console.log("Creates a new BHN (Bun + Hono + Next.js) project.");
    process.exit(0);
  }

  const projectName = args[0];

  if (!PROJECT_NAME_RE.test(projectName)) {
    console.error(`Error: Invalid project name "${projectName}".`);
    console.error(
      "Must start with a lowercase letter and contain only lowercase letters, numbers, hyphens, and underscores.",
    );
    process.exit(1);
  }

  const dest = resolve(process.cwd(), projectName);

  if (existsSync(dest)) {
    console.error(`Error: Directory "${projectName}" already exists.`);
    process.exit(1);
  }

  return { projectName, dest };
}

// --- Copy Template ---

// Template-only directories, excluded at the repo root. `infra` (the Caddy
// proxy) stays behind because scaffolded apps consume the template repo's
// published proxy image instead of building their own copy — see the proxy
// section of DEPLOYMENT.md.
const EXCLUDE_ROOT_DIRS = new Set(["bin", "docs", "infra"]);
// VCS internals and build output, excluded wherever they appear so a dirty
// template checkout can never leak artifacts into a scaffold.
const EXCLUDE_ANYWHERE_DIRS = new Set([
  ".git",
  "node_modules",
  ".turbo",
  ".next",
  "dist",
]);
// SECURITY.md tells people where to report problems in the template itself, and
// LICENSE is the template's: an app's owner picks their own.
const EXCLUDE_FILES = new Set([".env.local", "SECURITY.md", "LICENSE"]);

export async function copyTemplate(templateDir: string, dest: string) {
  await cp(templateDir, dest, {
    recursive: true,
    filter: (src) => {
      const rel = src.replace(templateDir, "").replace(/^\//, "");

      // Allow root directory itself
      if (rel === "") return true;

      // Check directory exclusions
      const segments = rel.split("/");
      if (EXCLUDE_ROOT_DIRS.has(segments[0])) return false;
      if (segments.some((segment) => EXCLUDE_ANYWHERE_DIRS.has(segment)))
        return false;

      // Check file exclusions
      if (EXCLUDE_FILES.has(basename(rel))) return false;

      return true;
    },
  });
  await stripTemplateOnlyContent(dest);
}

// --- Template-only Content ---

// Parts of shared files that only make sense in the template repo — the CI
// job that tests this generator, the proxy build (its source in `infra/`
// stays behind), how to install and run `bun create bnh` — are fenced with
// markers and cut from every scaffolded file before placeholders are rewritten:
//
//   <!-- template-only --> … <!-- /template-only -->
//     Markdown: each marker on its own line to cut whole lines, or both
//     inside one paragraph to cut a phrase. Keep markers out of code fences,
//     where GitHub would render them.
//   # template-only … # /template-only
//     YAML and shell: each marker alone on its line. Markers in a shell
//     script must not interrupt a backslash-continued command.
//
// Markdown that only a scaffold should show stays hidden in the template in
// an HTML comment that opens with a `<!-- scaffold-only` line and closes with
// a `-->` line; scaffolds keep what is between them.
const TEMPLATE_ONLY_PATTERNS = [
  /^[ \t]*<!-- template-only -->[ \t]*\r?\n[\s\S]*?^[ \t]*<!-- \/template-only -->[ \t]*(?:\r?\n|$)/gm,
  /<!-- template-only -->[\s\S]*?<!-- \/template-only -->/g,
  /^[ \t]*# template-only[ \t]*\r?\n[\s\S]*?^[ \t]*# \/template-only[ \t]*(?:\r?\n|$)/gm,
];
const SCAFFOLD_ONLY_BLOCK =
  /^[ \t]*<!-- scaffold-only[ \t]*\r?\n([\s\S]*?)^[ \t]*-->[ \t]*(?:\r?\n|$)/gm;
const LEFTOVER_MARKER =
  /<!-- \/?template-only -->|<!-- scaffold-only|^[ \t]*# \/?template-only[ \t]*$/m;

export function stripTemplateOnly(content: string, file = "input"): string {
  let stripped = content;
  for (const pattern of TEMPLATE_ONLY_PATTERNS) {
    stripped = stripped.replace(pattern, "");
  }
  stripped = stripped.replace(SCAFFOLD_ONLY_BLOCK, "$1");

  const leftover = LEFTOVER_MARKER.exec(stripped);
  if (leftover) {
    throw new Error(
      `${file}: unmatched template marker "${leftover[0].trim()}" — every opening marker needs its closing one on a later line`,
    );
  }
  return stripped;
}

async function stripTemplateOnlyContent(dest: string) {
  const entries = await readdir(dest, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const filePath = join(entry.parentPath, entry.name);
    const bytes = await readFile(filePath);
    // Binary files (icons, images) carry no markers.
    if (bytes.includes(0)) continue;

    const content = bytes.toString("utf-8");
    if (!content.includes("template-only") && !content.includes("scaffold-only")) {
      continue;
    }
    const stripped = stripTemplateOnly(content, relative(dest, filePath));
    if (stripped !== content) await writeFile(filePath, stripped);
  }
}

// --- Sentinel Replacement ---

const REPLACEMENT_FILES = [
  // Config & Environment
  "package.json",
  // Scaffolds install the template's tested lockfile, renamed with the
  // workspaces, instead of resolving every version fresh.
  "bun.lock",
  "apps/api/package.json",
  "apps/web/package.json",
  "apps/ws/package.json",
  "apps/cron/package.json",
  "apps/migrate/package.json",
  "packages/db/package.json",
  "packages/email/package.json",
  "packages/otel/package.json",
  "packages/shared/package.json",
  "apps/api/bunfig.toml",
  "apps/cron/bunfig.toml",
  "apps/migrate/bunfig.toml",
  "apps/web/bunfig.toml",
  "apps/ws/bunfig.toml",
  "packages/db/bunfig.toml",
  "packages/email/bunfig.toml",
  "packages/otel/bunfig.toml",
  "packages/shared/bunfig.toml",
  "packages/test-support/package.json",
  ".env.example",
  "apps/web/.env.example",
  "apps/web/.env.local.example",
  "docker-compose.yml",

  // Application Code
  // Every file that references an @app/* package name (imports, turbo
  // prune/--filter targets, etc.) must be listed here, or the scaffolded
  // project keeps a dangling @app/ reference after the packages are renamed
  // to the new scope.
  "apps/api/src/index.ts",
  "apps/api/src/__tests__/change-email.test.ts",
  "apps/api/src/lib/auth.ts",
  "apps/api/src/lib/avatar.ts",
  "apps/api/src/routes/account.ts",
  "apps/api/src/__tests__/avatar.test.ts",
  "apps/api/src/lib/config.ts",
  "apps/api/src/lib/logger.ts",
  "apps/api/src/lib/redis.ts",
  "apps/api/src/middleware/trace-http.ts",
  "apps/api/src/instrumentation.ts",
  "apps/api/src/test-preload.ts",
  "apps/api/src/db/seed.ts",
  "apps/api/src/routes/admin.ts",
  "apps/cron/src/cleanup-predicates.ts",
  "apps/cron/src/cleanup-predicates.test.ts",
  "apps/cron/src/retention.ts",
  "apps/web/src/app/layout.tsx",
  "apps/web/src/app/auth/layout.tsx",
  "apps/web/src/components/auth/auth-shell.tsx",
  "apps/web/src/app/page.tsx",
  "apps/web/src/app/settings/_components/errors.ts",
  "apps/web/src/app/manifest.json",
  "apps/web/src/components/chat/chat-page.tsx",
  "apps/web/src/components/avatar/avatar-editor-modal.tsx",
  "apps/web/src/stores/avatar.ts",
  "apps/web/src/stores/avatar.test.ts",
  "apps/web/src/hooks/use-websocket.ts",
  "apps/ws/README.md",
  "apps/ws/src/auth.ts",
  "apps/ws/src/index.ts",
  "apps/ws/src/instrumentation.ts",
  "apps/ws/src/presence.ts",
  "apps/ws/src/presence.test.ts",
  "apps/ws/src/protocol.ts",
  "packages/db/src/tracing.ts",
  "packages/otel/src/trace.ts",
  "packages/email/src/index.ts",
  "packages/email/src/templates/layout.tsx",
  "apps/api/src/__tests__/error-redaction.test.ts",
  "apps/api/src/__tests__/network-fakes.test.ts",
  "apps/api/src/__tests__/network-fakes.ts",
  "apps/api/src/__tests__/sign-up.test.ts",
  "apps/api/src/lib/turnstile.ts",
  "apps/api/src/lib/turnstile.test.ts",
  "apps/api/src/app.ts",
  "apps/api/src/middleware/trace-http.test.ts",
  "apps/api/src/test-support/mocks.ts",
  "apps/migrate/src/migrate.ts",
  "apps/migrate/src/redact-url.test.ts",
  "apps/web/src/app/settings/_components/profile-section.tsx",
  "apps/web/src/components/auth/register-form.test.tsx",
  "apps/web/src/components/auth/register-form.tsx",
  "apps/web/src/components/auth/login-form.tsx",
  "apps/web/src/components/ui/turnstile-submit-button.tsx",
  "apps/web/src/app/auth/forgot-password/page.tsx",
  "apps/web/src/app/auth/verify-email/page.tsx",
  "apps/web/src/lib/sign-in-options.ts",
  "packages/db/src/errors.ts",
  "packages/email/src/index.test.ts",
  "packages/test-support/src/network-guard.ts",
  "apps/api/src/__tests__/passkey.test.ts",
  "apps/web/src/lib/passkey-errors.ts",

  // CI/CD & Deployment
  ".github/workflows/ci.yml",
  ".github/workflows/redeploy.yml",
  "apps/api/Dockerfile",
  "apps/web/Dockerfile",
  "apps/ws/Dockerfile",
  "apps/cron/Dockerfile",
  "apps/migrate/Dockerfile",
  "DEPLOYMENT.md",

  // Other
  "CLAUDE.md",
  "scripts/check-peer-deps.ts",
  "scripts/integration-test.sh",
  "apps/api/src/__tests__/setup.ts",
  "apps/api/src/__tests__/require-database.ts",
  "apps/cron/src/cleanup.ts",
  "packages/shared/src/index.ts",
  "README.md",
];

interface Replacements {
  projectName: string;
  displayName: string;
  dbName: string;
  scope: string;
}

export async function replaceInFiles(dest: string, r: Replacements) {
  for (const file of REPLACEMENT_FILES) {
    const filePath = join(dest, file);

    if (!existsSync(filePath)) {
      continue;
    }

    // copyTemplate has already cut template-only blocks, so a sentence that
    // names the placeholders (CLAUDE.md's maintainer notes) never reaches a
    // scaffold half-substituted.
    let content = await readFile(filePath, "utf-8");

    // Replace @app/ scope (before other replacements to avoid partial matches)
    content = content.replaceAll("@app/", `@${r.scope}/`);

    // Handle root package.json specially — use JSON parse/stringify
    // to safely rename and remove the bin field
    if (file === "package.json") {
      const pkg = JSON.parse(content);
      pkg.name = r.projectName;
      delete pkg.bin;
      delete pkg.scripts?.["test:scaffold"];
      content = JSON.stringify(pkg, null, 2) + "\n";
    }

    // The lockfile records the root package name; keep it in step with the
    // rename above so the install doesn't treat the root as changed.
    if (file === "bun.lock") {
      content = content.replace(/("workspaces": \{\s*"": \{\s*"name": )"[^"]*"/, `$1${JSON.stringify(r.projectName)}`);
    }

    // Replace display name (MyApp → PascalCase derived name)
    content = content.replaceAll("MyApp", r.displayName);

    // Replace db name (myapp → derived db name)
    // This naturally handles myapp_test → derived_test
    content = content.replaceAll("myapp", r.dbName);

    // Replace bun-template references (in README, etc.)
    content = content.replaceAll("bun-template", r.projectName);

    await writeFile(filePath, content);
  }
}

// --- Install & Init ---

async function installDeps(dest: string) {
  console.log("Installing dependencies...");
  await $`cd ${dest} && bun install`.quiet();
}

async function initGit(dest: string) {
  await $`cd ${dest} && git init`.quiet();
  await $`cd ${dest} && git add -A`.quiet();
  await $`cd ${dest} && git commit -m "Initial commit from create-bnh"`.quiet();
  console.log("Initialized git repository.");
}

function printSummary(projectName: string) {
  console.log("");
  console.log(`Done! Created ${projectName}.`);
  console.log("");
  console.log("Next steps:");
  console.log(`  cd ${projectName}`);
  console.log("  # Edit .env with your secrets");
  console.log("  docker compose up -d postgres redis");
  console.log("  bun run db:migrate");
  console.log("  bun run dev");
}

// --- Main ---

async function main() {
  const { projectName, dest } = parseArgs();

  const displayName = toDisplayName(projectName);
  const dbName = toDbName(projectName);
  const scope = projectName;

  console.log(`Creating ${projectName}...`);
  console.log(`  Display name: ${displayName}`);
  console.log(`  Database name: ${dbName}`);
  console.log(`  Workspace scope: @${scope}/`);
  console.log("");

  const templateDir = resolve(import.meta.dirname, "..");
  await copyTemplate(templateDir, dest);
  console.log("Copied template files.");

  await replaceInFiles(dest, { projectName, displayName, dbName, scope });
  console.log("Replaced sentinel values.");

  await cp(join(dest, ".env.example"), join(dest, ".env"));
  await cp(
    join(dest, "apps/web/.env.local.example"),
    join(dest, "apps/web/.env.local"),
  );
  console.log("Created .env files from examples.");

  await installDeps(dest);
  await initGit(dest);
  printSummary(projectName);
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
