// Fills the Supabase values in .env.local from the running local stack.
// Other lines are left alone. Values that differ from the local ones, such as
// a hosted project's keys, are only replaced with --force.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";

const FILE = ".env.local";

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readStatus() {
  try {
    return JSON.parse(
      execFileSync("pnpm", ["-s", "supabase", "status", "-o", "json"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
  } catch (error) {
    // Never print stdout: it holds the keys.
    const reason = error.stderr?.trim() || error.message;
    return fail(
      `${reason}\nCould not read the local Supabase status. Is Docker running, and has \`pnpm db:start\` finished?`,
    );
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

const current = parseEnv(text);
const conflicts = Object.keys(values).filter(
  (name) => current[name] && current[name] !== values[name],
);
if (conflicts.length > 0 && !process.argv.includes("--force")) {
  fail(
    `${FILE} already has different values for: ${conflicts.join(", ")}\nRe-run with --force to replace them with the local ones.`,
  );
}

for (const [name, value] of Object.entries(values)) {
  // Same spellings the env loaders accept, and every duplicate of the line.
  const line = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=.*$`, "gm");
  const before = text;
  text = text.replace(line, () => `${name}=${value}`);
  if (text === before && parseEnv(text)[name] !== value) {
    text = `${text.trimEnd()}\n${name}=${value}\n`;
  }
}

if (exists) chmodSync(FILE, 0o600);
writeFileSync(FILE, text, { mode: 0o600 });
console.log(`Wrote ${Object.keys(values).length} Supabase values to ${FILE}`);
