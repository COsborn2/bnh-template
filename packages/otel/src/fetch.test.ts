import { afterAll, expect, test } from "bun:test";
import { tracedFetch } from "./fetch.js";
import { recordSpansForTests } from "./testing.js";

const recorder = recordSpansForTests();
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => new Response(new URL(request.url).search) });
afterAll(async () => {
  await server.stop(true);
  await recorder.stop();
});

test("the span records the URL without its query, which the request still sends", async () => {
  const url = `http://127.0.0.1:${server.port}/geocode`;
  const response = await tracedFetch(`${url}?apiKey=FAKE-API-KEY#top`);
  expect(await response.text()).toBe("?apiKey=FAKE-API-KEY");

  const [span] = recorder.spans();
  expect(span?.attributes["url.full"]).toBe(url);
  expect(JSON.stringify([span?.name, span?.attributes])).not.toContain("FAKE-API-KEY");
});
