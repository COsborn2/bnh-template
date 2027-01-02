/**
 * Passkeys (@better-auth/passkey) through the PRODUCTION app and a real
 * database, so the real wiring runs: the `passkey` table mapping, the
 * rpID/origin derived from BETTER_AUTH_URL, the "user verification required"
 * policy and the impersonation guard.
 *
 * A browser normally produces the WebAuthn responses. `SoftAuthenticator`
 * below stands in for it: a P-256 key pair that builds the registration
 * (attestation "none") and sign-in (assertion) payloads byte for byte, so the
 * server's real signature verification runs.
 */

import { describe, expect, test } from "bun:test";
// Stop with directions when there is no usable database.
import "./require-database.js";
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@app/db";
import {
  passkey as passkeyTable,
  session as sessionTable,
  user as userTable,
} from "@app/db/schema";
import { MAX_NAME_LENGTH } from "@app/shared";

const { app } = await import("../app.js");
const { auth } = await import("../lib/auth.js");
const { betterAuthBaseUrl } = await import("../lib/config.js");
const { uniqueEmail } = await import("./setup.js");

const RP_ID = new URL(betterAuthBaseUrl).hostname;

// ---------------------------------------------------------------------------
// 1. A software authenticator
// ---------------------------------------------------------------------------

const b64u = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const sha256 = (data: Uint8Array | string) =>
  createHash("sha256").update(data).digest();

// Authenticator-data flag bits (WebAuthn §6.1).
const USER_PRESENT = 0x01;
const USER_VERIFIED = 0x04;
const ATTESTED_CREDENTIAL = 0x40;

interface RegistrationOptions {
  challenge: string;
  rp: { id: string; name: string };
  user: { id: string };
  authenticatorSelection?: {
    residentKey?: string;
    userVerification?: string;
  };
}

interface AuthenticationOptions {
  challenge: string;
  rpId: string;
  userVerification?: string;
}

class SoftAuthenticator {
  readonly credentialId = randomBytes(32);
  private readonly privateKey: KeyObject;
  private readonly x: Buffer;
  private readonly y: Buffer;

  constructor() {
    const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.privateKey = pair.privateKey;
    const jwk = pair.publicKey.export({ format: "jwk" });
    this.x = Buffer.from(jwk.x!, "base64url");
    this.y = Buffer.from(jwk.y!, "base64url");
  }

  /** COSE_Key for ES256: {1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y}. */
  private coseKey(): Buffer {
    return Buffer.concat([
      Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
      this.x,
      Buffer.from([0x22, 0x58, 0x20]),
      this.y,
    ]);
  }

  private authData(flags: number, attested: boolean): Buffer {
    const head = Buffer.concat([
      sha256(RP_ID),
      Buffer.from([flags]),
      Buffer.alloc(4), // signature counter 0: the authenticator keeps none
    ]);
    if (!attested) return head;
    const idLength = Buffer.alloc(2);
    idLength.writeUInt16BE(this.credentialId.length);
    return Buffer.concat([
      head,
      Buffer.alloc(16), // AAGUID
      idLength,
      this.credentialId,
      this.coseKey(),
    ]);
  }

  private clientData(type: string, challenge: string, origin: string): Buffer {
    return Buffer.from(
      JSON.stringify({ type, challenge, origin, crossOrigin: false }),
    );
  }

  /** What `navigator.credentials.create()` hands back, as JSON. */
  register(options: RegistrationOptions, origin = betterAuthBaseUrl) {
    const authData = this.authData(
      USER_PRESENT | USER_VERIFIED | ATTESTED_CREDENTIAL,
      true,
    );
    // CBOR {"fmt": "none", "attStmt": {}, "authData": <bytes>}
    const attestationObject = Buffer.concat([
      Buffer.from([0xa3, 0x63]),
      Buffer.from("fmt"),
      Buffer.from([0x64]),
      Buffer.from("none"),
      Buffer.from([0x67]),
      Buffer.from("attStmt"),
      Buffer.from([0xa0, 0x68]),
      Buffer.from("authData"),
      Buffer.from([0x58, authData.length]),
      authData,
    ]);
    return {
      id: b64u(this.credentialId),
      rawId: b64u(this.credentialId),
      type: "public-key",
      authenticatorAttachment: "platform",
      response: {
        clientDataJSON: b64u(
          this.clientData("webauthn.create", options.challenge, origin),
        ),
        attestationObject: b64u(attestationObject),
        transports: ["internal"],
      },
    };
  }

  /** What `navigator.credentials.get()` hands back, as JSON. */
  authenticate(
    options: AuthenticationOptions,
    { userVerified = true, origin = betterAuthBaseUrl } = {},
  ) {
    const authData = this.authData(
      USER_PRESENT | (userVerified ? USER_VERIFIED : 0),
      false,
    );
    const clientDataJSON = this.clientData(
      "webauthn.get",
      options.challenge,
      origin,
    );
    const signature = sign(
      "sha256",
      Buffer.concat([authData, sha256(clientDataJSON)]),
      this.privateKey,
    );
    return {
      id: b64u(this.credentialId),
      rawId: b64u(this.credentialId),
      type: "public-key",
      authenticatorAttachment: "platform",
      response: {
        clientDataJSON: b64u(clientDataJSON),
        authenticatorData: b64u(authData),
        signature: b64u(signature),
      },
    };
  }
}

// ---------------------------------------------------------------------------
// 2. Helpers
// ---------------------------------------------------------------------------

/** Create a verified user via the testUtils plugin and log them in. */
async function createLoggedInUser() {
  const ctx = await auth.$context;
  const testHelpers = (
    ctx as unknown as {
      test: {
        createUser: (data: Record<string, unknown>) => Record<string, unknown>;
        saveUser: (
          user: Record<string, unknown>,
        ) => Promise<Record<string, unknown> & { id: string; email: string }>;
        login: (params: { userId: string }) => Promise<{ headers: Headers }>;
      };
    }
  ).test;

  const user = await testHelpers.saveUser(
    testHelpers.createUser({
      email: uniqueEmail("passkey"),
      name: "Passkey User",
      emailVerified: true,
    }),
  );
  const login = await testHelpers.login({ userId: user.id });
  return { user, cookie: login.headers.get("cookie") || "" };
}

/** `name=value` pairs from a response's Set-Cookie headers. */
function cookiesFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((setCookie) => setCookie.split(";")[0])
    .join("; ");
}

function joinCookies(...cookies: string[]): string {
  return cookies.filter(Boolean).join("; ");
}

// Passkey sign-in is rate limited per client address (kept in Redis across
// runs), so every request comes from its own.
function freshClientIp(): string {
  const octet = () => Math.floor(Math.random() * 254) + 1;
  return `198.19.${octet()}.${octet()}`;
}

async function authRequest(
  path: string,
  init: { cookie?: string; body?: unknown; ip?: string } = {},
): Promise<Response> {
  return await app.request(`/api/auth${path}`, {
    method: init.body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      origin: betterAuthBaseUrl,
      "x-real-ip": init.ip ?? freshClientIp(),
      ...(init.cookie ? { cookie: init.cookie } : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

/** The full "Add a passkey" ceremony for a signed-in user. */
async function registerPasskey(
  cookie: string,
  authenticator: SoftAuthenticator,
  name?: string,
) {
  const optionsRes = await authRequest("/passkey/generate-register-options", {
    cookie,
  });
  expect(optionsRes.status).toBe(200);
  const options = (await optionsRes.json()) as RegistrationOptions;
  const verifyRes = await authRequest("/passkey/verify-registration", {
    cookie: joinCookies(cookie, cookiesFrom(optionsRes)),
    body: { response: authenticator.register(options), name },
  });
  return { options, verifyRes };
}

/** The sign-in ceremony from a browser with no session. */
async function signInWithPasskey(
  authenticator: SoftAuthenticator,
  assertion: { userVerified?: boolean; origin?: string } = {},
) {
  const optionsRes = await authRequest(
    "/passkey/generate-authenticate-options",
  );
  expect(optionsRes.status).toBe(200);
  const options = (await optionsRes.json()) as AuthenticationOptions;
  const verifyRes = await authRequest("/passkey/verify-authentication", {
    cookie: cookiesFrom(optionsRes),
    body: { response: authenticator.authenticate(options, assertion) },
  });
  return { options, verifyRes };
}

function passkeyRows(userId: string) {
  return db
    .select()
    .from(passkeyTable)
    .where(eq(passkeyTable.userId, userId));
}

// ---------------------------------------------------------------------------
// 3. Tests
// ---------------------------------------------------------------------------

describe("passkey registration", () => {
  test("a signed-in user adds a passkey, bound to this site and to them", async () => {
    const { user, cookie } = await createLoggedInUser();
    const authenticator = new SoftAuthenticator();

    const { options, verifyRes } = await registerPasskey(
      cookie,
      authenticator,
      "Work laptop",
    );

    // The browser is told which site this is for and what kind of passkey
    // to make: one it can offer without an email, behind a biometric/PIN.
    expect(options.rp).toEqual({ id: RP_ID, name: process.env.APP_NAME || "MyApp" });
    expect(options.authenticatorSelection?.residentKey).toBe("required");
    expect(options.authenticatorSelection?.userVerification).toBe("required");

    expect(verifyRes.status).toBe(200);
    const rows = await passkeyRows(user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("Work laptop");
    expect(rows[0].credentialID).toBe(b64u(authenticator.credentialId));
    expect(rows[0].deviceType).toBe("singleDevice");
    expect(rows[0].backedUp).toBe(false);
    expect(rows[0].createdAt).toBeInstanceOf(Date);

    // Settings reads the list from here.
    const listRes = await authRequest("/passkey/list-user-passkeys", {
      cookie,
    });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as Array<{ id: string; name: string }>;
    expect(list.map((entry) => entry.name)).toEqual(["Work laptop"]);
  });

  test("needs a session", async () => {
    const res = await authRequest("/passkey/generate-register-options");
    expect(res.status).toBe(401);
  });

  test("refuses a session older than a day, with the code the settings page keys on", async () => {
    const { user, cookie } = await createLoggedInUser();
    await db
      .update(sessionTable)
      .set({ createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) })
      .where(eq(sessionTable.userId, user.id));

    const res = await authRequest("/passkey/generate-register-options", {
      cookie,
    });

    expect(res.status).toBe(403);
    expect(((await res.json()) as { code?: string }).code).toBe(
      "SESSION_NOT_FRESH",
    );
    expect(await passkeyRows(user.id)).toHaveLength(0);
  });

  test("an admin impersonating the user can neither add nor remove a passkey", async () => {
    const owner = await createLoggedInUser();
    const admin = await createLoggedInUser();
    expect(
      (await registerPasskey(owner.cookie, new SoftAuthenticator())).verifyRes
        .status,
    ).toBe(200);
    const [row] = await passkeyRows(owner.user.id);

    // What better-auth's admin plugin records on an impersonation session.
    await db
      .update(sessionTable)
      .set({ impersonatedBy: admin.user.id })
      .where(eq(sessionTable.userId, owner.user.id));

    const addRes = await authRequest("/passkey/generate-register-options", {
      cookie: owner.cookie,
    });
    expect(addRes.status).toBe(403);
    expect(((await addRes.json()) as { message?: string }).message).toBe(
      "Not available while impersonating",
    );

    const removeRes = await authRequest("/passkey/delete-passkey", {
      cookie: owner.cookie,
      body: { id: row.id },
    });
    expect(removeRes.status).toBe(403);
    expect(await passkeyRows(owner.user.id)).toHaveLength(1);
  });

  test("a name past the limit is refused, adding or renaming", async () => {
    const { user, cookie } = await createLoggedInUser();
    const tooLong = "x".repeat(MAX_NAME_LENGTH + 1);

    const added = await registerPasskey(cookie, new SoftAuthenticator(), tooLong);
    expect(added.verifyRes.status).toBe(400);
    expect(await passkeyRows(user.id)).toHaveLength(0);

    expect(
      (await registerPasskey(cookie, new SoftAuthenticator(), "Phone")).verifyRes.status,
    ).toBe(200);
    const [row] = await passkeyRows(user.id);
    const renameRes = await authRequest("/passkey/update-passkey", {
      cookie,
      body: { id: row.id, name: tooLong },
    });
    expect(renameRes.status).toBe(400);
    expect((await passkeyRows(user.id))[0].name).toBe("Phone");
  });

  test("a credential already on one account can't be added to another", async () => {
    const owner = await createLoggedInUser();
    const other = await createLoggedInUser();
    const authenticator = new SoftAuthenticator();
    expect(
      (await registerPasskey(owner.cookie, authenticator)).verifyRes.status,
    ).toBe(200);

    const { verifyRes } = await registerPasskey(other.cookie, authenticator);

    expect(verifyRes.ok).toBe(false);
    expect(await passkeyRows(other.user.id)).toHaveLength(0);
  });

  test("a response made for another site is rejected", async () => {
    const { user, cookie } = await createLoggedInUser();
    const authenticator = new SoftAuthenticator();
    const optionsRes = await authRequest("/passkey/generate-register-options", {
      cookie,
    });
    const options = (await optionsRes.json()) as RegistrationOptions;

    const res = await authRequest("/passkey/verify-registration", {
      cookie: joinCookies(cookie, cookiesFrom(optionsRes)),
      body: {
        response: authenticator.register(options, "https://evil.example"),
      },
    });

    expect(res.ok).toBe(false);
    expect(await passkeyRows(user.id)).toHaveLength(0);
  });
});

describe("passkey sign-in", () => {
  test("signs the owner in from a browser with no session", async () => {
    const { user, cookie } = await createLoggedInUser();
    const authenticator = new SoftAuthenticator();
    expect((await registerPasskey(cookie, authenticator)).verifyRes.status).toBe(
      200,
    );

    const { options, verifyRes } = await signInWithPasskey(authenticator);

    // No email was asked for, so the options name no particular credential.
    expect(options.rpId).toBe(RP_ID);
    expect(options.userVerification).toBe("required");
    expect(verifyRes.status).toBe(200);

    const sessionRes = await authRequest("/get-session", {
      cookie: cookiesFrom(verifyRes),
    });
    const session = (await sessionRes.json()) as {
      user: { id: string };
    } | null;
    expect(session?.user.id).toBe(user.id);
  });

  test("an assertion signed by a different key is rejected", async () => {
    const { cookie } = await createLoggedInUser();
    const real = new SoftAuthenticator();
    expect((await registerPasskey(cookie, real)).verifyRes.status).toBe(200);

    // Same credential id, someone else's private key.
    const forged = new SoftAuthenticator();
    Object.defineProperty(forged, "credentialId", { value: real.credentialId });
    const { verifyRes } = await signInWithPasskey(forged);

    expect(verifyRes.ok).toBe(false);
    expect(cookiesFrom(verifyRes)).not.toContain("session_token");
  });

  test("an assertion without user verification is rejected", async () => {
    const { cookie } = await createLoggedInUser();
    const authenticator = new SoftAuthenticator();
    expect((await registerPasskey(cookie, authenticator)).verifyRes.status).toBe(
      200,
    );

    const { verifyRes } = await signInWithPasskey(authenticator, {
      userVerified: false,
    });

    expect(verifyRes.ok).toBe(false);
    expect(cookiesFrom(verifyRes)).not.toContain("session_token");
  });

  test("an unknown passkey is rejected", async () => {
    const { verifyRes } = await signInWithPasskey(new SoftAuthenticator());
    expect(verifyRes.status).toBe(401);
  });

  test("a banned user is refused", async () => {
    const { user, cookie } = await createLoggedInUser();
    const authenticator = new SoftAuthenticator();
    expect((await registerPasskey(cookie, authenticator)).verifyRes.status).toBe(
      200,
    );
    await db
      .update(userTable)
      .set({ banned: true })
      .where(eq(userTable.id, user.id));

    const { verifyRes } = await signInWithPasskey(authenticator);

    expect(verifyRes.status).toBe(403);
    expect(cookiesFrom(verifyRes)).not.toContain("session_token");
  });

  test("asking for sign-in options is rate limited per client", async () => {
    const ip = freshClientIp();
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) {
      const res = await authRequest("/passkey/generate-authenticate-options", { ip });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 20)).toEqual(Array(20).fill(200));
    expect(statuses[20]).toBe(429);
  });
});

describe("passkey removal", () => {
  test("only the owner can remove a passkey, and it stops signing in", async () => {
    const owner = await createLoggedInUser();
    const other = await createLoggedInUser();
    const authenticator = new SoftAuthenticator();
    expect(
      (await registerPasskey(owner.cookie, authenticator)).verifyRes.status,
    ).toBe(200);
    const [row] = await passkeyRows(owner.user.id);

    const strangerRes = await authRequest("/passkey/delete-passkey", {
      cookie: other.cookie,
      body: { id: row.id },
    });
    expect(strangerRes.ok).toBe(false);
    expect(await passkeyRows(owner.user.id)).toHaveLength(1);

    const ownerRes = await authRequest("/passkey/delete-passkey", {
      cookie: owner.cookie,
      body: { id: row.id },
    });
    expect(ownerRes.status).toBe(200);
    expect(await passkeyRows(owner.user.id)).toHaveLength(0);

    const { verifyRes } = await signInWithPasskey(authenticator);
    expect(verifyRes.status).toBe(401);
  });

  test("deleting the account removes its passkeys", async () => {
    const { user, cookie } = await createLoggedInUser();
    expect(
      (await registerPasskey(cookie, new SoftAuthenticator())).verifyRes.status,
    ).toBe(200);

    await db.delete(userTable).where(eq(userTable.id, user.id));

    expect(await passkeyRows(user.id)).toHaveLength(0);
  });
});
