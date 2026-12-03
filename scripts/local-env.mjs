// Fills the Supabase values in .env.local from the running local stack.
// Other lines are left alone. Values that differ from the local ones, such as
// a hosted project's keys, are only replaced with --force.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";

const FILE = ".env.local";

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readStatus() {
  let stdout;
  try {
    stdout = execFileSync("pnpm", ["-s", "supabase", "status", "-o", "json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    // Never print stdout: it holds the keys.
    const reason = error.stderr?.trim() || "supabase status failed.";
    return fail(
      `${reason}\nCould not read the local Supabase status. Is Docker running, and has \`pnpm db:start\` finished?`,
    );
  }
  try {
    return JSON.parse(stdout);
  } catch {
    return fail("supabase status did not print JSON.");
  }
}

const status = readStatus();
const values = {
  NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY,
  SUPABASE_SECRET_KEY: status.SECRET_KEY,
};

const missing = Object.keys(values).filter((name) => !values[name]);
if (missing.length > 0) {
  fail(`supabase status did not report: ${missing.join(", ")}`);
}

const exists = existsSync(FILE);
let text = readFileSync(exists ? FILE : ".env.example", "utf8");

// Every line that sets `name`, in any spelling the env loaders accept,
// including duplicates that an earlier or later line shadows.
const linesFor = (name) =>
  new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}(?:[ \\t]*=|:[ \\t]).*$`, "gm");
const valueIn = (name, line) =>
  parseEnv(line.replace(/^([^=:]*):/, "$1="))[name] ?? "";

const conflicts = Object.entries(values)
  .filter(([name, value]) =>
    Array.from(text.matchAll(linesFor(name)), ([line]) =>
      valueIn(name, line),
    ).some((found) => found !== "" && found !== value),
  )
  .map(([name]) => name);

if (conflicts.length > 0 && !process.argv.includes("--force")) {
  fail(
    `${FILE} already has different values for: ${conflicts.join(", ")}\nRe-run with --force to replace them with the local ones.`,
  );
}

for (const [name, value] of Object.entries(values)) {
  if (linesFor(name).test(text)) {
    // A line that already holds the local value keeps any trailing comment.
    text = text.replace(linesFor(name), (line) =>
      valueIn(name, line) === value ? line : `${name}=${value}`,
    );
  } else {
    text = `${text.trimEnd()}\n${name}=${value}\n`;
  }
}

// Local-only defaults, written only when the variable is empty. A hosted
// project gets its own values from its owner.
const localDefaults = {
  CRON_SECRET: () => randomBytes(32).toString("base64"),
  // Encrypts connected-account tokens; a hosted project's owner sets its own.
  TOKEN_ENCRYPTION_KEY: () => randomBytes(32).toString("base64"),
  // Where the local database's scheduler reaches the dev server.
  JOBS_TICK_URL: () => "http://host.docker.internal:3000/api/jobs/tick",
  // The test page server's address, reachable only while the app runs locally.
  URL_FETCH_ALLOW_LOCAL: () => "127.0.0.1:3999",
  // Derives the demo identity provider's passwords. Local only.
  AUTH_MOCK_SECRET: () => randomBytes(32).toString("base64"),
};
for (const [name, make] of Object.entries(localDefaults)) {
  if (parseEnv(text)[name]) continue;
  const value = make();
  text = linesFor(name).test(text)
    ? text.replace(linesFor(name), `${name}=${value}`)
    : `${text.trimEnd()}\n${name}=${value}\n`;
}

if (exists) chmodSync(FILE, 0o600);
writeFileSync(FILE, text, { mode: 0o600 });
console.log(`Wrote ${Object.keys(values).length} Supabase values to ${FILE}`);
