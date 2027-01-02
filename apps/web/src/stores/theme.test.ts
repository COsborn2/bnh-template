import { afterEach, expect, test } from "bun:test";
import { useThemeStore } from "./theme";

// These tests have no DOM: each one gives the store its own localStorage.
const initialState = useThemeStore.getState();
const realStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
afterEach(() => {
  if (realStorage) Object.defineProperty(globalThis, "localStorage", realStorage);
  else delete (globalThis as { localStorage?: Storage }).localStorage;
  useThemeStore.setState(initialState, true);
});

function stubStorage(get: () => Storage) {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get });
}

test("a picked theme applies and is saved for next time", () => {
  const saved = new Map<string, string>();
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
  } as Storage;
  stubStorage(() => storage);

  useThemeStore.getState().setPreference("light");
  expect(useThemeStore.getState()).toMatchObject({ preference: "light", resolved: "light" });
  expect(saved.get("theme-preference")).toBe("light");
});

test("with storage blocked, a picked theme still applies", () => {
  // Chrome with site data blocked, Firefox with dom.storage off, a sandboxed frame.
  stubStorage(() => {
    throw new DOMException("Access is denied for this document.", "SecurityError");
  });

  expect(() => useThemeStore.getState().setPreference("dark")).not.toThrow();
  expect(useThemeStore.getState()).toMatchObject({ preference: "dark", resolved: "dark" });
});
