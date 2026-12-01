import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { beforeEach, describe, expect, it } from "vitest";

const script = resolve("scripts/local-env.mjs");
const local = {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "local-publishable",
  SUPABASE_SECRET_KEY: "local-secret",
};

let dir: string;
const envFile = () => join(dir, ".env.local");
const written = () => parseEnv(readFileSync(envFile(), "utf8"));

function stubPnpm(body: string) {
  writeFileSync(join(dir, "pnpm"), `#!/bin/sh\n${body}\n`);
  chmodSync(join(dir, "pnpm"), 0o755);
}

function run(...args: string[]) {
  try {
    execFileSync(process.execPath, [script, ...args], {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
      env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}` },
    });
    return { code: 0, stderr: "" };
  } catch (error) {
    const failure = error as { status: number; stderr: string };
    return { code: failure.status, stderr: failure.stderr };
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "local-env-"));
  writeFileSync(
    join(dir, ".env.example"),
    "# header\nNEXT_PUBLIC_SUPABASE_URL=\nNEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=\nSUPABASE_SECRET_KEY=\nAI_MOCK=1\n",
  );
  stubPnpm(
    `echo '${JSON.stringify({
      API_URL: local.NEXT_PUBLIC_SUPABASE_URL,
      PUBLISHABLE_KEY: local.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      SECRET_KEY: local.SUPABASE_SECRET_KEY,
    })}'`,
  );
});

describe("pnpm env:local", () => {
  it("creates a private file from the example", () => {
    expect(run().code).toBe(0);
    expect(written()).toEqual({ ...local, AI_MOCK: "1" });
    expect(statSync(envFile()).mode & 0o777).toBe(0o600);
  });

  it("keeps other values and tightens an existing file", () => {
    writeFileSync(envFile(), "GROQ_API_KEY=mine\n", { mode: 0o644 });
    expect(run().code).toBe(0);
    expect(written()).toEqual({ ...local, GROQ_API_KEY: "mine" });
    expect(statSync(envFile()).mode & 0o777).toBe(0o600);
  });

  it("can be run twice", () => {
    run();
    const first = readFileSync(envFile(), "utf8");
    expect(run().code).toBe(0);
    expect(readFileSync(envFile(), "utf8")).toBe(first);
  });

  it.each([
    ["plain", "NEXT_PUBLIC_SUPABASE_URL=https://hosted.test"],
    ["exported", "export NEXT_PUBLIC_SUPABASE_URL=https://hosted.test"],
    ["spaced", "  NEXT_PUBLIC_SUPABASE_URL = https://hosted.test"],
    [
      "duplicated",
      "NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321\nNEXT_PUBLIC_SUPABASE_URL=https://hosted.test",
    ],
    ["key only", "SUPABASE_SECRET_KEY=hosted-secret"],
  ])("refuses to replace a hosted value (%s)", (_label, content) => {
    writeFileSync(envFile(), `${content}\n`);
    const { code, stderr } = run();
    expect(code).toBe(1);
    expect(stderr).toContain("--force");
    expect(stderr).not.toContain("hosted-secret");
    expect(readFileSync(envFile(), "utf8")).toBe(`${content}\n`);

    expect(run("--force").code).toBe(0);
    expect(written()).toEqual(local);
  });

  it("passes on the reason when Supabase is not running", () => {
    stubPnpm("echo 'no such container' >&2; exit 1");
    const { code, stderr } = run();
    expect(code).toBe(1);
    expect(stderr).toContain("no such container");
    expect(stderr).toContain("pnpm db:start");
  });
});
