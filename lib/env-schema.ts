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
  /** Cloudflare Workers AI, for free illustrations and backgrounds ("cloudflare:<model>" in AI_CHAIN_IMAGE). */
  CLOUDFLARE_ACCOUNT_ID: optionalString,
  CLOUDFLARE_API_TOKEN: optionalString,
  /** Azure OpenAI in Microsoft Foundry, for images ("azure:<deployment>" in AI_CHAIN_IMAGE): the resource's endpoint and key. */
  AZURE_OPENAI_ENDPOINT: optionalString,
  AZURE_OPENAI_API_KEY: optionalString,
  /** A FLUX deployment's endpoint, copied from Foundry's "View code" (…/providers/blackforestlabs/…). */
  AZURE_FLUX_ENDPOINT: optionalString,
  AI_CHAIN_DRAFT: optionalString,
  AI_CHAIN_EXTRACT: optionalString,
  AI_CHAIN_CROSSCHECK: optionalString,
  AI_CHAIN_VISION: optionalString,
  AI_CHAIN_DOCUMENT: optionalString,
  AI_CHAIN_VERIFY: optionalString,
  // The art director, the reviewer and the image model of the AI pipeline.
  AI_CHAIN_DESIGN: optionalString,
  AI_CHAIN_REVIEW: optionalString,
  /** The judge of the AI-made post's options (a strong vision model); the review chain when unset. */
  AI_CHAIN_JUDGE: optionalString,
  AI_CHAIN_IMAGE: optionalString,
  // Reasoning effort sent to OpenRouter models; empty sends none (the model's default).
  OPENROUTER_REASONING: z.preprocess(blankToUndefined, z.enum(["none", "minimal", "low", "medium", "high"]).optional()),
  // The most a workspace's OpenRouter calls may cost in a day (UTC), in US dollars.
  // Beyond it, chains skip OpenRouter and fall back to the free providers.
  AI_DAILY_BUDGET_USD: z.preprocess(blankToUndefined, z.coerce.number().min(0).max(1000).optional()),
  // "server": the job runner draws each post for the AI review (draw_post),
  // and the open campaign page draws one it could not.
  // "browser": only the open campaign page draws them.
  // "skip": the review reads the layout without images (tests, seeds).
  REVIEW_PREVIEWS: z.preprocess(blankToUndefined, z.enum(["server", "browser", "skip"]).default("server")),
  // 1: the campaign's lead post is designed as a finished post by the image model (a creative
  // brief, three options judged, the best kept) and rebuilt as editable layers
  // (lib/jobs/handlers/ai-post.ts); any failure keeps the art director's design.
  // 0 (the default): the art director's layouts only, as before.
  AI_FINISHED_POSTS: flag,
  EMBEDDING_MODEL: optionalString,
  EMBEDDING_DIM: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().positive().optional(),
  ),
  AI_MOCK: flag,
  CHANNELS_MOCK: flag,
  // A local stand-in for Google and Microsoft sign-in, for demos and tests.
  // Ignored unless APP_URL is on this machine (lib/auth/mock.ts).
  AUTH_MOCK: flag,
  AUTH_MOCK_SECRET: z.preprocess(blankToUndefined, z.string().min(32).optional()),

  // Sign-in with Google and Microsoft. Supabase Auth holds the same values
  // (supabase/config.jsonc); the app needs them to ask the provider whether
  // a sign-in still stands.
  GOOGLE_OAUTH_CLIENT_ID: optionalString,
  GOOGLE_OAUTH_CLIENT_SECRET: optionalString,
  AZURE_OAUTH_CLIENT_ID: optionalString,
  AZURE_OAUTH_CLIENT_SECRET: optionalString,
  // A tenant id limits Microsoft sign-in to one organisation.
  AZURE_OAUTH_TENANT: optionalString,

  LINKEDIN_CLIENT_ID: optionalString,
  LINKEDIN_CLIENT_SECRET: optionalString,
  META_APP_ID: optionalString,
  META_APP_SECRET: optionalString,
  // Instagram Login has its own app id and secret, shown under Instagram > API setup.
  INSTAGRAM_APP_ID: optionalString,
  INSTAGRAM_APP_SECRET: optionalString,
  RESEND_API_KEY: optionalString,
  // Error tracking (Sentry). Empty turns it off.
  SENTRY_DSN: optionalString,
  NEXT_PUBLIC_SENTRY_DSN: optionalString,
  EMAIL_FROM: z.preprocess(
    blankToUndefined,
    z.string().min(3).default("Aurelle <onboarding@resend.dev>"),
  ),
});

/**
 * Google or Microsoft sign-in needs its secret, and the encryption key that
 * keeps the provider's refresh tokens: without them nobody could be cut off
 * later, so starting without them is refused.
 */
const checkedSchema = envSchema.superRefine((value, context) => {
  for (const [id, secret] of [
    ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET"],
    ["AZURE_OAUTH_CLIENT_ID", "AZURE_OAUTH_CLIENT_SECRET"],
  ] as const) {
    if (!value[id]) continue;
    if (!value[secret]) context.addIssue({ code: "custom", path: [secret], message: `is required when ${id} is set` });
    if (!value.TOKEN_ENCRYPTION_KEY) context.addIssue({ code: "custom", path: ["TOKEN_ENCRYPTION_KEY"], message: `is required when ${id} is set` });
  }
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = checkedSchema.safeParse(source);
  if (result.success) return result.data;

  // Name the variable and the rule, never the value: it may be a secret.
  const problems = result.error.issues.map(
    (issue) => `  ${issue.path.join(".")}: ${issue.message}`,
  );
  throw new Error(`Invalid environment variables:\n${problems.join("\n")}`);
}
