# Railway template

[railway.com/deploy/bun-nextjs-hono-starter](https://railway.com/deploy/bun-nextjs-hono-starter) creates a Railway project with every service already configured: Steps 1–7 of [DEPLOYMENT.md](../../DEPLOYMENT.md) in one click. `template.json` is what it should contain, and `check.ts` lists what differs in the live one:

```sh
bun infra/railway-template/check.ts
```

A change goes in two places: `template.json` here, and the template in Railway. Change it when a service gains a required variable, a port or a health check.

Railway's public API can't edit a template's services, but Railway's own agent can (the `railway-agent` tool of Railway's MCP server, which needs any project in the same workspace). Give it the template's `id` and the exact values from `template.json`. It stages them in a draft, which you review and apply in the [template editor](https://railway.com/workspace/templates/da092721-5130-49bf-b16b-2ad72d1f57aa) (workspace **Templates**). Then run `check.ts` again: it should print `The Railway template matches template.json.`

To edit by hand instead, for each service that `check.ts` names:

1. **Variables → Raw Editor → JSON**: replace everything with that service's `variables` object from `template.json`.
2. Edit each variable listed under `optional` and tick **Mark as optional**.
3. **Settings**: set the image, icon, health check path, restart policy and cron schedule. On `cron`, set the restart policy first: the editor locks it once there is a schedule.

The template's own **Settings** tab (not a service's) has its name and description, which Railway limits to 75 characters. Then apply the changes.

Publishing the template can change its code, the last part of its address, and Railway then no longer finds it under the old one. `check.ts` reads the template by its `id`, which stays the same, and says when the code has changed: update `code` in `template.json`, and `bun test bin` names every file that still has the old one.

Rules that keep a deploy working (`bin/railway-template.test.ts` checks the first four):

- **No `${{shared.…}}` references.** A template can't create shared variables, so they would be empty in the new project. Secrets live on `api`, and other services reference them there.
- **No required variable without a value**, so the template deploys without typing anything.
- **App images use `:latest`.** A `sha-` tag would freeze new projects on an old version. CI pins each app to its own images on its first deploy.
- **`migrate` and `cron` start as placeholders** (`busybox`, which exits at once), so the database stays empty until the app's own images replace them. Running this repo's `migrate` there would record its newest migration, and drizzle skips every migration older than the last one recorded: an app scaffolded earlier could silently lose its own.
- **Icons stay where they are.** Every project created from the template loads its service icons from `icons/` on `main`, so moving or deleting one breaks it there too. The logos come from [Simple Icons](https://simpleicons.org) (CC0), and the bolt and clock from [Lucide](https://lucide.dev) (ISC).
- **The GHCR packages stay public**, so a new project can pull them before it has any of its own.
