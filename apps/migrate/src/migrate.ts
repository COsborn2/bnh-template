import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { loggableError } from "@app/db/errors";
import { withoutPassword } from "./redact-url";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

// Use max 1 connection for migrations
const client = postgres(connectionString, { max: 1 });
const db = drizzle(client);

try {
  console.log("Running migrations...");

  const migrationsFolder = fileURLToPath(new URL("./migrations", import.meta.url));
  await migrate(db, { migrationsFolder });

  console.log("Migrations complete.");
} catch (error) {
  const message =
    error instanceof Error ? error.message : "Unknown migration error";
  const inspected =
    typeof Bun !== "undefined" ? Bun.inspect(error) : String(error);

  // Not the raw error: a failed statement's detail can echo the data it
  // tripped on ("Key (email)=(…) is duplicated"). Its code, table and
  // constraint stay.
  console.error("Migration failed:", loggableError(error));

  if (
    message.includes("ECONNREFUSED") ||
    inspected.includes('code: "ECONNREFUSED"') ||
    inspected.includes("ECONNREFUSED")
  ) {
    console.error("");
    console.error("Postgres is not reachable using DATABASE_URL.");
    console.error(
      "For local dev, make sure Docker is running and start the database with:",
    );
    console.error("  docker compose up -d postgres");
    console.error("");
    // Deploy logs keep this line, so not the password.
    console.error(`Current DATABASE_URL: ${withoutPassword(connectionString)}`);
  }

  process.exit(1);
} finally {
  // Explicit exit: postgres-js can keep the event loop alive after
  // migrations complete, so don't rely on a natural exit here.
  // process.exit(1) in the catch above terminates immediately, so this
  // finally block only runs on the success path.
  await client.end();
  process.exit(0);
}
