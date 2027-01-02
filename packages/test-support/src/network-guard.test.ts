import { afterEach, describe, expect, test } from "bun:test";
import dns from "node:dns";
import { lookup, resolveMx, resolveTxt } from "node:dns/promises";
import https from "node:https";
import net from "node:net";
import {
  NetworkBlockedError,
  fakeDnsHost,
  fakeHttpHost,
  isLoopbackHost,
  takeViolations,
} from "./network-guard";

// Every blocked call below is deliberate: drain the record so the guard's
// own afterEach doesn't fail these tests for it.
afterEach(() => {
  takeViolations();
});

function blockedAs(api: string) {
  return expect.objectContaining({ name: "NetworkBlockedError", api });
}

describe("isLoopbackHost", () => {
  test.each([
    ["localhost", true],
    ["api.localhost", true],
    ["127.0.0.1", true],
    ["127.8.9.10", true],
    ["::1", true],
    ["[::1]", true],
    ["::ffff:127.0.0.1", true],
    ["0.0.0.0", true],
    ["LOCALHOST.", true],
    ["example.com", false],
    ["10.0.0.1", false],
    ["169.254.169.254", false],
    ["::ffff:10.0.0.1", false],
    ["localhost.example.com", false],
  ])("%s → %p", (host, expected) => {
    expect(isLoopbackHost(host)).toBe(expected);
  });
});

describe("fetch", () => {
  test("refuses an outside host and records it", async () => {
    await expect(fetch("https://api.example.test/v1/thing?q=1")).rejects.toEqual(
      blockedAs("fetch"),
    );
    expect(takeViolations()).toEqual([
      { api: "fetch", target: "https://api.example.test/v1/thing" },
    ]);
  });

  test("reaches a loopback server", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response("local") });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(await res.text()).toBe("local");
      const viaName = await fetch(`http://localhost:${server.port}/`);
      expect(viaName.status).toBe(200);
    } finally {
      server.stop(true);
    }
    expect(takeViolations()).toEqual([]);
  });

  test("a faked host answers with the request it was sent, until uninstalled", async () => {
    const seen: Request[] = [];
    const uninstall = fakeHttpHost("api.example.test", (req) => {
      seen.push(req);
      return Response.json({ ok: true }, { status: 201 });
    });
    try {
      const res = await fetch("https://api.example.test/items", {
        method: "POST",
        headers: { "x-key": "k" },
        body: "payload",
      });
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ ok: true });
      expect(seen[0]!.method).toBe("POST");
      expect(seen[0]!.headers.get("x-key")).toBe("k");
      expect(await seen[0]!.text()).toBe("payload");
    } finally {
      uninstall();
    }
    await expect(fetch("https://api.example.test/items")).rejects.toBeInstanceOf(
      NetworkBlockedError,
    );
  });

  test("faking a host twice throws (a leaked fake)", () => {
    const uninstall = fakeHttpHost("dup.example.test", () => new Response());
    try {
      expect(() => fakeHttpHost("dup.example.test", () => new Response())).toThrow(
        "already faked",
      );
    } finally {
      uninstall();
    }
  });

  test("leaves data: URLs alone", async () => {
    const res = await fetch("data:text/plain,hello");
    expect(await res.text()).toBe("hello");
  });
});

describe("dns", () => {
  test("refuses an outside name", async () => {
    await expect(resolveMx("example.test")).rejects.toEqual(blockedAs("dns.resolveMx"));
    await expect(lookup("example.test")).rejects.toEqual(blockedAs("dns.lookup"));
    expect(takeViolations().map((v) => v.target)).toEqual(["example.test", "example.test"]);
  });

  test("resolves localhost and IP literals for real", async () => {
    expect((await lookup("localhost")).address).toMatch(/^(127\.|::1$)/);
    expect(await lookup("10.1.2.3")).toEqual({ address: "10.1.2.3", family: 4 });
    expect(takeViolations()).toEqual([]);
  });

  test("a faked name answers MX and lookup; other records are ENODATA", async () => {
    const uninstall = fakeDnsHost("mail.example.test", {
      mx: [{ exchange: "mx1.mail.example.test", priority: 10 }],
      addresses: ["203.0.113.7", "2001:db8::7"],
    });
    try {
      expect(await resolveMx("mail.example.test")).toEqual([
        { exchange: "mx1.mail.example.test", priority: 10 },
      ]);
      expect(await lookup("mail.example.test")).toEqual({ address: "203.0.113.7", family: 4 });
      expect(await lookup("mail.example.test", { all: true })).toEqual([
        { address: "203.0.113.7", family: 4 },
        { address: "2001:db8::7", family: 6 },
      ]);
      await expect(resolveTxt("mail.example.test")).rejects.toMatchObject({
        code: "ENODATA",
        syscall: "queryTxt",
      });
    } finally {
      uninstall();
    }
    expect(takeViolations()).toEqual([]);
  });

  test("a faked name with no MX answers ENODATA; a faked error answers that code", async () => {
    const uninstallNoMx = fakeDnsHost("no-mail.example.test", {});
    const uninstallNx = fakeDnsHost("typo.example.test", { error: "ENOTFOUND" });
    try {
      await expect(resolveMx("no-mail.example.test")).rejects.toMatchObject({
        code: "ENODATA",
        syscall: "queryMx",
      });
      await expect(resolveMx("typo.example.test")).rejects.toMatchObject({ code: "ENOTFOUND" });
      await expect(lookup("typo.example.test")).rejects.toMatchObject({
        code: "ENOTFOUND",
        syscall: "getaddrinfo",
      });
    } finally {
      uninstallNoMx();
      uninstallNx();
    }
  });

  test("the callback API is guarded and faked the same way", async () => {
    const uninstall = fakeDnsHost("cb.example.test", { addresses: ["203.0.113.9"] });
    try {
      const answer = await new Promise<[string, number]>((resolve, reject) =>
        dns.lookup("cb.example.test", (err, address, family) =>
          err ? reject(err) : resolve([address, family]),
        ),
      );
      expect(answer).toEqual(["203.0.113.9", 4]);
      const blocked = await new Promise<Error | null>((resolve) =>
        dns.resolveMx("outside.example.test", (err) => resolve(err)),
      );
      expect(blocked).toBeInstanceOf(NetworkBlockedError);
      await expect(dns.promises.resolveMx("outside.example.test")).rejects.toBeInstanceOf(
        NetworkBlockedError,
      );
    } finally {
      uninstall();
    }
  });
});

describe("sockets", () => {
  test("refuses node:net and node:https connections to an outside host", () => {
    expect(() => net.connect({ host: "db.example.test", port: 5432 })).toThrow(
      NetworkBlockedError,
    );
    expect(() => net.connect(6379, "203.0.113.5")).toThrow(NetworkBlockedError);
    expect(() => https.request("https://api.example.test/")).toThrow(NetworkBlockedError);
    expect(takeViolations().map((v) => v.api)).toEqual(["socket", "socket", "socket"]);
  });

  test("connects to a loopback listener", async () => {
    const server = net.createServer((socket) => socket.end("hi"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as net.AddressInfo;
    try {
      const reply = await new Promise<string>((resolve, reject) => {
        const socket = net.connect(port, "127.0.0.1");
        let data = "";
        socket.on("data", (chunk) => (data += chunk));
        socket.on("end", () => resolve(data));
        socket.on("error", reject);
      });
      expect(reply).toBe("hi");
    } finally {
      server.close();
    }
  });

  test("refuses WebSocket and Bun.connect to an outside host", () => {
    expect(() => new WebSocket("wss://ws.example.test/socket")).toThrow(NetworkBlockedError);
    expect(() =>
      Bun.connect({ hostname: "203.0.113.5", port: 443, socket: { data() {} } }),
    ).toThrow(NetworkBlockedError);
    expect(takeViolations().map((v) => v.api)).toEqual(["WebSocket", "Bun.connect"]);
  });
});

test("a test whose code swallows the blocked call still fails", async () => {
  const child = Bun.spawn(
    [process.execPath, "test", "./src/fixtures/swallowed-violation.fixture.ts"],
    { cwd: `${import.meta.dir}/..`, stdout: "pipe", stderr: "pipe" },
  );
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  const output = stdout + stderr;
  expect(exitCode).not.toBe(0);
  expect(output).toContain("(fail) swallowed fetch");
  expect(output).toContain("fetch → https://api.example.test/thing");
  expect(output).toContain("(fail) swallowed dns");
  expect(output).toContain("dns.resolveMx → example.test");
  // The clean test is unaffected (non-TTY output lists failures only).
  expect(output).toMatch(/\b1 pass\b/);
  expect(output).toMatch(/\b2 fail\b/);
});
