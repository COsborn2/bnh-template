// A test file imports a module through a "?real" query specifier to load the
// real one beside its own bun mock.module registration (module mocks are keyed
// by resolved specifier, so the query misses them).
// TypeScript can't resolve query-suffixed paths; callers cast the import to
// `typeof import("<plain specifier>")` to recover the real types.
declare module "*?real";
