#!/usr/bin/env bun
/**
 * Lists what differs between the live Railway template and template.json.
 * Edits are made in Railway, by its agent or by hand (see README.md), and this
 * says what is left.
 */
import spec from "./template.json";

type SpecService = {
  image: string;
  icon: string;
  restartPolicy: string;
  healthcheckPath?: string;
  startCommand?: string;
  cronSchedule?: string;
  volume?: string;
  public?: boolean;
  variables: Record<string, { value: string; description: string }>;
  optional?: string[];
};
export type Spec = { id: string; code: string; name: string; description: string; services: Record<string, SpecService> };

type LiveService = {
  name: string;
  icon?: string | null;
  source?: { image?: string | null } | null;
  deploy?: Record<string, unknown> | null;
  networking?: {
    serviceDomains?: Record<string, { port?: number | null }> | null;
    tcpProxies?: object | null;
  } | null;
  volumeMounts?: Record<string, { mountPath?: string }> | null;
  variables?: Record<
    string,
    { defaultValue?: string | null; description?: string | null; isOptional?: boolean | null }
  > | null;
};
export type LiveTemplate = {
  code: string;
  status: string;
  name: string;
  description: string | null;
  serializedConfig: { services: Record<string, LiveService> };
};

/** Railway accepts `${{ a.B }}` and `${{a.B}}` alike. */
function normalize(value: unknown): string {
  return String(value ?? "").replace(/\$\{\{\s*(.*?)\s*\}\}/g, "${{$1}}");
}

export function templateDifferences(expected: Spec, live: LiveTemplate): string[] {
  const differences: string[] = [];
  const compare = (what: string, want: unknown, have: unknown) => {
    if (normalize(want) !== normalize(have)) {
      differences.push(`${what}: want ${JSON.stringify(want ?? "")}, have ${JSON.stringify(have ?? "")}`);
    }
  };

  compare("code", expected.code, live.code);
  compare("status", "PUBLISHED", live.status);
  compare("name", expected.name, live.name);
  compare("description", expected.description, live.description);

  const liveServices = new Map(Object.values(live.serializedConfig.services).map((service) => [service.name, service]));
  for (const name of liveServices.keys()) {
    if (!(name in expected.services)) differences.push(`${name}: not in template.json`);
  }

  for (const [name, want] of Object.entries(expected.services)) {
    const have = liveServices.get(name);
    if (!have) {
      differences.push(`${name}: missing`);
      continue;
    }
    compare(`${name} image`, want.image, have.source?.image);
    compare(`${name} icon`, want.icon, have.icon);
    compare(`${name} restart policy`, want.restartPolicy, have.deploy?.restartPolicyType);
    if (want.restartPolicy === "ON_FAILURE") {
      compare(`${name} restart retries`, 10, have.deploy?.restartPolicyMaxRetries ?? 10);
    }
    compare(`${name} healthcheck path`, want.healthcheckPath, have.deploy?.healthcheckPath);
    compare(`${name} start command`, want.startCommand, have.deploy?.startCommand);
    compare(`${name} schedule`, want.cronSchedule, have.deploy?.cronSchedule);
    compare(`${name} volume`, want.volume, Object.values(have.volumeMounts ?? {})[0]?.mountPath);
    compare(`${name} public domain`, want.public ?? false, Object.keys(have.networking?.serviceDomains ?? {}).length > 0);
    // Only the proxy is public, and it listens on Railway's default port.
    for (const domain of Object.values(have.networking?.serviceDomains ?? {})) {
      compare(`${name} HTTP proxy port`, 8080, domain.port ?? 8080);
    }
    compare(`${name} public TCP port`, false, Object.keys(have.networking?.tcpProxies ?? {}).length > 0);

    const variables = have.variables ?? {};
    for (const variable of Object.keys(variables)) {
      if (!(variable in want.variables)) differences.push(`${name} ${variable}: remove it`);
    }
    for (const [variable, { value, description }] of Object.entries(want.variables)) {
      const current = variables[variable];
      if (!current) {
        differences.push(`${name} ${variable}: missing`);
        continue;
      }
      compare(`${name} ${variable}`, value, current.defaultValue);
      compare(`${name} ${variable} description`, description, current.description);
      compare(`${name} ${variable} optional`, want.optional?.includes(variable) ?? false, current.isOptional ?? false);
    }
  }
  return differences;
}

if (import.meta.main) {
  // Anyone can read a published template, so this needs no token. Asked for by
  // id, because publishing a template can change its code. Railway answers that
  // only when `status` is among the fields ("Not Authorized" otherwise).
  const response = await fetch("https://backboard.railway.com/graphql/v2", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query: "query ($id: String!) { template(id: $id) { code status name description serializedConfig } }",
      variables: { id: spec.id },
    }),
  });
  const { data, errors } = (await response.json()) as {
    data?: { template: LiveTemplate | null };
    errors?: { message: string }[];
  };
  if (!data?.template) {
    console.error(`Could not read template ${spec.id}: ${errors?.[0]?.message ?? response.status}`);
    process.exit(2);
  }
  const differences = templateDifferences(spec, data.template);
  for (const difference of differences) console.log(`- ${difference}`);
  console.log(differences.length ? `${differences.length} differences.` : "The Railway template matches template.json.");
  process.exit(differences.length ? 1 : 0);
}
