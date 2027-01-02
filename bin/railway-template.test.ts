import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type LiveTemplate, type Spec, templateDifferences } from "../infra/railway-template/check";
import template from "../infra/railway-template/template.json";

const spec: Spec = template;

/** What Railway would return for a template that matches the spec. */
function liveTemplate(): LiveTemplate {
  return {
    code: spec.code,
    status: "PUBLISHED",
    name: spec.name,
    description: spec.description,
    serializedConfig: {
      services: Object.fromEntries(
        Object.entries(spec.services).map(([name, service]) => [
          `id-${name}`,
          {
            name,
            icon: service.icon,
            source: { image: service.image },
            deploy: {
              restartPolicyType: service.restartPolicy,
              healthcheckPath: service.healthcheckPath ?? null,
              startCommand: service.startCommand ?? null,
              cronSchedule: service.cronSchedule ?? null,
            },
            networking: service.public ? { serviceDomains: { "<hasDomain>": {} } } : null,
            volumeMounts: service.volume ? { [`id-${name}`]: { mountPath: service.volume } } : null,
            variables: Object.fromEntries(
              Object.entries(service.variables).map(([variable, { value, description }]) => [
                variable,
                { defaultValue: value, description, isOptional: service.optional?.includes(variable) ?? false },
              ]),
            ),
          },
        ]),
      ),
    },
  };
}

describe("the Railway template's contents", () => {
  test("every reference points at a variable the template creates", () => {
    const broken: string[] = [];
    for (const [name, service] of Object.entries(spec.services)) {
      for (const [variable, { value }] of Object.entries(service.variables)) {
        for (const [, reference = ""] of value.matchAll(/\$\{\{\s*(.*?)\s*\}\}/g)) {
          if (/^secret\(\d+, "[^"]+"\)$/.test(reference)) continue;
          const [owner, key] = reference.includes(".") ? reference.split(".", 2) : [name, reference];
          const target = spec.services[owner!];
          const exists = key === "RAILWAY_PUBLIC_DOMAIN"
            ? target?.public
            : key === "RAILWAY_PRIVATE_DOMAIN" || (key !== undefined && key in (target?.variables ?? {}));
          if (!target || !exists) broken.push(`${name}.${variable} -> ${reference}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  test("it deploys without typing anything: every variable without a value is optional", () => {
    for (const [name, service] of Object.entries(spec.services)) {
      const blank = Object.keys(service.variables).filter((variable) => !service.variables[variable]!.value);
      expect({ name, blank: blank.sort() }).toEqual({ name, blank: [...(service.optional ?? [])].sort() });
    }
  });

  test("it runs the starter's latest images, but never its migrations", () => {
    const starterImages = Object.fromEntries(
      Object.entries(spec.services)
        .filter(([, { image }]) => image.startsWith("ghcr.io/cosborn2/bnh-template/"))
        .map(([name, { image }]) => [name, image]),
    );
    // migrate and cron are placeholders until the app's own images replace
    // them: see infra/railway-template/README.md.
    expect(starterImages).toEqual(
      Object.fromEntries(
        ["api", "web", "ws", "proxy"].map((name) => [name, `ghcr.io/cosborn2/bnh-template/${name}:latest`]),
      ),
    );
  });

  test("it has a service for every app, which CI deploys by name", () => {
    const apps = readdirSync(resolve(import.meta.dir, "../apps"));
    expect(apps.filter((app) => !(app in spec.services))).toEqual([]);
  });

  test("every service has its own icon in this repo", () => {
    const base = "https://raw.githubusercontent.com/COsborn2/bnh-template/main/";
    const icons = Object.values(spec.services).map(({ icon }) => icon);
    expect(new Set(icons).size).toBe(icons.length);
    expect(
      icons.filter((icon) => !icon.startsWith(base) || !existsSync(resolve(import.meta.dir, "..", icon.slice(base.length)))),
    ).toEqual([]);
  });

  test("every link to it uses its code", () => {
    const stale = ["README.md", "DEPLOYMENT.md", "CLAUDE.md", "infra/railway-template/README.md"].flatMap((file) => {
      const text = readFileSync(resolve(import.meta.dir, "..", file), "utf8");
      const codes = [...text.matchAll(/(?:railway\.com\/deploy\/|Railway template `)([\w-]+)/g)].map(([, code]) => code);
      if (!codes.length) return [`${file}: no link`];
      return [...new Set(codes)].filter((code) => code !== spec.code).map((code) => `${file}: ${code}`);
    });
    expect(stale).toEqual([]);
  });

  test("its description fits Railway's limit", () => {
    expect(spec.description.length).toBeLessThanOrEqual(75);
  });
});

describe("templateDifferences", () => {
  test("finds none in a matching template, however references are spaced", () => {
    const live = liveTemplate();
    live.serializedConfig.services["id-ws"]!.variables!.REDIS_URL!.defaultValue = "${{ Redis.REDIS_URL }}";
    expect(templateDifferences(spec, live)).toEqual([]);
  });

  test("names what was changed, removed or added by hand", () => {
    const live = liveTemplate();
    live.code = "old-code";
    const { "id-api": api, "id-cron": cron, "id-migrate": migrate, "id-Postgres": postgres, "id-proxy": proxy } = live.serializedConfig.services;
    api!.deploy!.healthcheckPath = null;
    api!.variables!.WS_API_SECRET!.defaultValue = "${{shared.WS_API_SECRET}}";
    api!.variables!.APP_URL = { defaultValue: "https://example.com" };
    delete api!.variables!.PORT;
    cron!.deploy!.cronSchedule = null;
    migrate!.deploy!.restartPolicyMaxRetries = 0;
    proxy!.networking!.serviceDomains = { "<hasDomain>:3000": { port: 3000 } };
    postgres!.networking = { tcpProxies: { "5432": {} } };
    delete live.serializedConfig.services["id-web"];
    live.serializedConfig.services.extra = { name: "extra" };

    expect(templateDifferences(spec, live)).toEqual([
      `code: want "${spec.code}", have "old-code"`,
      "extra: not in template.json",
      "Postgres public TCP port: want false, have true",
      "migrate restart retries: want 10, have 0",
      'api healthcheck path: want "/api/health", have ""',
      "api APP_URL: remove it",
      "api PORT: missing",
      expect.stringMatching(/^api WS_API_SECRET: want ".*secret\(64.*", have ".*shared\.WS_API_SECRET.*"$/),
      "web: missing",
      "proxy HTTP proxy port: want 8080, have 3000",
      'cron schedule: want "0 0 * * *", have ""',
    ]);
  });
});
