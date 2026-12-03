import { spawnSync } from "node:child_process";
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
/** The written file without the local-only defaults the script adds. */
const supabaseValues = () =>
  Object.fromEntries(
    Object.entries(written()).filter(([name]) => !["CRON_SECRET", "TOKEN_ENCRYPTION_KEY", "JOBS_TICK_URL", "URL_FETCH_ALLOW_LOCAL", "AUTH_MOCK_SECRET"].includes(name)),
  );

function stubPnpm(body: string) {
  writeFileSync(join(dir, "pnpm"), `#!/bin/sh\n${body}\n`);
  chmodSync(join(dir, "pnpm"), 0o755);
}

const SECRETS = ["local-secret", "hosted-secret", "sb_secret_fake"];

function run(...args: string[]) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}` },
  });
  const output = result.stdout + result.stderr;
  for (const secret of SECRETS) expect(output).not.toContain(secret);
  return { code: result.status, stderr: result.stderr };
}

function stubStatus(status: Record<string, string>) {
  stubPnpm(`echo '${JSON.stringify(status)}'`);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "local-env-"));
  writeFileSync(
    join(dir, ".env.example"),
    "# header\nNEXT_PUBLIC_SUPABASE_URL=\nNEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=\nSUPABASE_SECRET_KEY=\nAI_MOCK=1\n",
  );
  stubStatus({
    API_URL: local.NEXT_PUBLIC_SUPABASE_URL,
    PUBLISHABLE_KEY: local.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    SECRET_KEY: local.SUPABASE_SECRET_KEY,
  });
});

describe("pnpm env:local", () => {
  it("creates a private file from the example", () => {
    expect(run().code).toBe(0);
    const { CRON_SECRET, TOKEN_ENCRYPTION_KEY, JOBS_TICK_URL, URL_FETCH_ALLOW_LOCAL, AUTH_MOCK_SECRET, ...rest } = written();
    expect(rest).toEqual({ ...local, AI_MOCK: "1" });
    expect(URL_FETCH_ALLOW_LOCAL).toBe("127.0.0.1:3999");
    expect(Buffer.from(CRON_SECRET ?? "", "base64")).toHaveLength(32);
    expect(Buffer.from(TOKEN_ENCRYPTION_KEY ?? "", "base64")).toHaveLength(32);
    expect(TOKEN_ENCRYPTION_KEY).not.toBe(CRON_SECRET);
    expect(JOBS_TICK_URL).toBe("http://host.docker.internal:3000/api/jobs/tick");
    // The demo sign-in's own secret, separate from the others.
    expect(Buffer.from(AUTH_MOCK_SECRET ?? "", "base64")).toHaveLength(32);
    expect(AUTH_MOCK_SECRET).not.toBe(CRON_SECRET);
    expect(statSync(envFile()).mode & 0o777).toBe(0o600);
  });

  it("keeps other values and tightens an existing file", () => {
    writeFileSync(envFile(), "GROQ_API_KEY=mine\nCRON_SECRET=keep-me\n", { mode: 0o644 });
    expect(run().code).toBe(0);
    expect(supabaseValues()).toEqual({ ...local, GROQ_API_KEY: "mine" });
    expect(written().CRON_SECRET).toBe("keep-me");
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
    [
      "shadowed by a later local line",
      "NEXT_PUBLIC_SUPABASE_URL=https://hosted.test\nSUPABASE_SECRET_KEY=hosted-secret\nNEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321\nSUPABASE_SECRET_KEY=local-secret",
    ],
    [
      "shadowed by a later empty line",
      "SUPABASE_SECRET_KEY=hosted-secret\nSUPABASE_SECRET_KEY=",
    ],
    ["colon form", "SUPABASE_SECRET_KEY: hosted-secret"],
    ["key only", "SUPABASE_SECRET_KEY=hosted-secret"],
  ])("refuses to replace a hosted value (%s)", (_label, content) => {
    writeFileSync(envFile(), `${content}\n`);
    const { code, stderr } = run();
    expect(code).toBe(1);
    expect(stderr).toContain("--force");
    expect(stderr).not.toContain("hosted-secret");
    expect(readFileSync(envFile(), "utf8")).toBe(`${content}\n`);

    expect(run("--force").code).toBe(0);
    expect(supabaseValues()).toEqual(local);
    expect(readFileSync(envFile(), "utf8")).not.toContain("hosted");
  });

  it("keeps a comment on a line that already holds the local value", () => {
    const line = "SUPABASE_SECRET_KEY=local-secret # from the local stack";
    writeFileSync(envFile(), `${line}\n`);
    expect(run().code).toBe(0);
    expect(readFileSync(envFile(), "utf8")).toContain(line);
  });

  it("writes nothing when the status lacks a key, even with --force", () => {
    writeFileSync(envFile(), "SUPABASE_SECRET_KEY=hosted-secret\n");
    stubStatus({ API_URL: local.NEXT_PUBLIC_SUPABASE_URL });
    const { code, stderr } = run("--force");
    expect(code).toBe(1);
    expect(stderr).toContain("SUPABASE_SECRET_KEY");
    expect(readFileSync(envFile(), "utf8")).toBe(
      "SUPABASE_SECRET_KEY=hosted-secret\n",
    );
  });

  it("rejects output that is not JSON without repeating it", () => {
    stubPnpm("echo sb_secret_fake");
    const { code, stderr } = run();
    expect(code).toBe(1);
    expect(stderr).toContain("did not print JSON");
  });

  it("passes on the reason when Supabase is not running", () => {
    stubPnpm("echo sb_secret_fake; echo 'no such container' >&2; exit 1");
    const { code, stderr } = run();
    expect(code).toBe(1);
    expect(stderr).toContain("no such container");
    expect(stderr).toContain("pnpm db:start");
  });
});
