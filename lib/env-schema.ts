import { z } from "zod";

const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalString = z.preprocess(blankToUndefined, z.string().optional());

const httpUrl = z.url({ protocol: /^https?$/ });

const flag = z.preprocess(
  blankToUndefined,
  z
    .enum(["0", "1"])
    .default("0")
    .transform((value) => value === "1"),
);

const base64Bytes = (bytes: number) =>
  z
    .string()
    .refine(
      (value) =>
        /^[A-Za-z0-9+/]+={0,2}$/.test(value) &&
        Buffer.from(value, "base64").length === bytes,
      `must be ${bytes} random bytes encoded as base64`,
    );

export const envSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: httpUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  SUPABASE_SECRET_KEY: optionalString,
  APP_URL: z.preprocess(
    blankToUndefined,
    httpUrl.default("http://localhost:3000"),
  ),
  CRON_SECRET: z.preprocess(blankToUndefined, z.string().min(32).optional()),
  JOBS_TICK_URL: z.preprocess(blankToUndefined, httpUrl.optional()),
  // Exact "ip:port" pairs the URL importer may reach locally, for tests only.
  // Ignored unless APP_URL itself is on localhost.
  URL_FETCH_ALLOW_LOCAL: optionalString,
  TOKEN_ENCRYPTION_KEY: z.preprocess(
    blankToUndefined,
    base64Bytes(32).optional(),
  ),

  GOOGLE_GENERATIVE_AI_API_KEY: optionalString,
  GROQ_API_KEY: optionalString,
  OPENROUTER_API_KEY: optionalString,
  AI_CHAIN_DRAFT: optionalString,
  AI_CHAIN_EXTRACT: optionalString,
  AI_CHAIN_CROSSCHECK: optionalString,
  AI_CHAIN_VISION: optionalString,
  AI_CHAIN_DOCUMENT: optionalString,
  AI_CHAIN_VERIFY: optionalString,
  EMBEDDING_MODEL: optionalString,
  EMBEDDING_DIM: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().positive().optional(),
  ),
  AI_MOCK: flag,
  CHANNELS_MOCK: flag,

  LINKEDIN_CLIENT_ID: optionalString,
  LINKEDIN_CLIENT_SECRET: optionalString,
  META_APP_ID: optionalString,
  META_APP_SECRET: optionalString,
  // Instagram Login has its own app id and secret, shown under Instagram > API setup.
  INSTAGRAM_APP_ID: optionalString,
  INSTAGRAM_APP_SECRET: optionalString,
  RESEND_API_KEY: optionalString,
  EMAIL_FROM: z.preprocess(
    blankToUndefined,
    z.string().min(3).default("Marketing Content Platform <onboarding@resend.dev>"),
  ),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;

  // Name the variable and the rule, never the value: it may be a secret.
  const problems = result.error.issues.map(
    (issue) => `  ${issue.path.join(".")}: ${issue.message}`,
  );
  throw new Error(`Invalid environment variables:\n${problems.join("\n")}`);
}
