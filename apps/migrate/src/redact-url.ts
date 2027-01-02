/**
 * A connection string fit to print: its password, in the userinfo or as a
 * `password=` parameter, shown as `***`. Something that doesn't parse as a
 * URL (a libpq key=value string, a typo) could hold the password anywhere,
 * so none of it is shown.
 */
export function withoutPassword(connectionString: string): string {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    return "(not a URL, so not shown)";
  }
  if (url.password) url.password = "***";
  if (url.searchParams.has("password")) url.searchParams.set("password", "***");
  return url.toString();
}
