// A failed query's error carries the query's parameter values (drizzle's
// message and stack, node-postgres's detail): log it as loggableError(err),
// never as itself. Its own entry point, so a job can import it without
// opening the pool (or meeting a test's mock of "@app/db").
export { loggableError, type LoggableError } from "@app/otel/errors";
