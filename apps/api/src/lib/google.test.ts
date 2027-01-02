import { expect, test } from "bun:test";
import { googleCredentials } from "./google.js";

test("Google sign-in needs both its variables", () => {
  expect(googleCredentials({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" })).toEqual({
    clientId: "id",
    clientSecret: "secret",
  });
  for (const env of [
    {},
    { GOOGLE_CLIENT_ID: "id" },
    { GOOGLE_CLIENT_SECRET: "secret" },
    { GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" },
  ]) {
    expect(googleCredentials(env)).toBeNull();
  }
});
