// A real run of the AI-made post (AI_FINISHED_POSTS) on the LOCAL database,
// with the real models from .env.local. Not part of any test suite: it costs
// money and takes a few minutes.
//
//   pnpm tsx scripts/real-scene-post.ts <product-image-path>
//
// It seeds a throwaway workspace, campaign and lead post with the given image
// as a library photo (its cutout computed as ingest does), runs the lead's
// design_post job with real models, draws every size of the result on the
// server to PNG, and prints each AI call, whether the AI post was kept (or why
// not) and where the PNGs are. .env.local is read, never printed.

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { extname, resolve } from "node:path";
import { parseEnv } from "node:util";

const OUT = "/private/tmp/claude-501/s/704994509986/scratchpad/real-run";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

// "server-only" is a marker Next resolves itself; outside Next it must be a no-op (as vitest's alias makes it).
register(
  `data:text/javascript,${encodeURIComponent(
    'export async function resolve(specifier, context, next) { if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true }; return next(specifier, context); }',
  )}`,
);

const imagePath = process.argv[2];
if (!imagePath) fail("Usage: pnpm tsx scripts/real-scene-post.ts <product-image-path>");
if (!existsSync(imagePath)) fail(`No file at ${imagePath}`);

// .env.local into process.env, values never printed.
if (existsSync(".env.local")) {
  const values = parseEnv(readFileSync(".env.local", "utf8"));
  for (const [name, value] of Object.entries(values)) if (process.env[name] === undefined) process.env[name] = value;
}
for (const name of ["AZURE_OPENAI_ENDPOINT", "AZURE_OPENAI_API_KEY"]) {
  if (!process.env[name]?.trim()) fail(`${name} is missing (set it in .env.local). Nothing was run.`);
}

// Always the local Supabase, whatever .env.local points at.
let status: Record<string, string>;
try {
  status = JSON.parse(execFileSync("pnpm", ["-s", "exec", "supabase", "status", "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })) as Record<string, string>;
} catch {
  fail("Could not read the local Supabase status. Is Docker running, and has `pnpm db:start` finished?");
}
const api = status.API_URL ?? "";
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(api)) fail("The local Supabase API is not on localhost: refusing to run.");
const secret = status.SECRET_KEY ?? status.SERVICE_ROLE_KEY;
const publishable = status.PUBLISHABLE_KEY ?? status.ANON_KEY;
if (!secret || !publishable) fail("The local Supabase status gave no keys.");
process.env.NEXT_PUBLIC_SUPABASE_URL = api;
process.env.SUPABASE_URL = api;
process.env.SUPABASE_SECRET_KEY = secret;
process.env.SUPABASE_SERVICE_ROLE_KEY = secret;
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = publishable;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = publishable;
// Real models, the AI-made post switched on, no browser previews.
process.env.AI_MOCK = "0";
process.env.AI_FINISHED_POSTS = "1";
process.env.CHANNELS_MOCK = "1";
process.env.REVIEW_PREVIEWS = "skip";

async function main() {
  const { createClient } = await import("@supabase/supabase-js");
  const { DEFAULT_COLORS, DEFAULT_FONTS } = await import("@/lib/brand/defaults");
  const { cutoutPng } = await import("@/lib/ingest/cutout");
  const { handlers } = await import("@/lib/jobs/handlers");
  const { aiPostEnabled } = await import("@/lib/jobs/handlers/ai-post");
  const { postDrawing } = await import("@/lib/jobs/handlers/draw");
  const { readDesign } = await import("@/lib/design/document");
  const { renderOnServer } = await import("@/lib/design/server/render");
  type Database = import("@/lib/db/types").Database;
  type Job = import("@/lib/jobs/runner").Job;

  if (!aiPostEnabled()) {
    fail("AI_FINISHED_POSTS is on but a model chain it needs is not set up: AI_CHAIN_IMAGE (an Azure FLUX deployment), AI_CHAIN_DESIGN and AI_CHAIN_REVIEW must each name a usable model.");
  }
  const db = createClient<Database>(api, secret!, { auth: { persistSession: false, autoRefreshToken: false } });

  // A throwaway owner and workspace.
  const email = `real-scene-${randomUUID()}@example.test`;
  const password = randomUUID();
  const user = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (user.error) fail(`Could not create the test user: ${user.error.message}`);
  const owner = createClient<Database>(api, publishable!, { auth: { persistSession: false, autoRefreshToken: false } });
  const signedIn = await owner.auth.signInWithPassword({ email, password });
  if (signedIn.error) fail(`Could not sign in: ${signedIn.error.message}`);
  const created = await owner.rpc("create_workspace", { workspace_name: "Real scene run" });
  if (created.error) fail(`Could not create the workspace: ${created.error.message}`);
  const ws = created.data as string;
  await db.from("workspaces").update({ review_written_posts: false }).eq("id", ws);
  // The live test campaign's brand (blush and soft white, black type), or the defaults with REAL_DEFAULT_BRAND=1.
  const brandColors = process.env.REAL_DEFAULT_BRAND ? DEFAULT_COLORS : { primary: "#111111", secondary: "#f8d7e3", accent: "#e8457f", background: "#fff8f2", text: "#111111" };
  const brandFonts = process.env.REAL_DEFAULT_BRAND ? DEFAULT_FONTS : { heading: "fraunces", body: DEFAULT_FONTS.body };
  const kit = await db.from("brand_kits").insert({ workspace_id: ws, colors: brandColors, fonts: brandFonts });
  if (kit.error) fail(`Could not save the brand kit: ${kit.error.message}`);

  // The product as a library photo, with its cutout as ingest computes it.
  const bytes = new Uint8Array(readFileSync(imagePath!));
  const ext = extname(imagePath!).toLowerCase();
  const mime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png";
  const photoPath = `${ws}/library/${randomUUID()}${ext || ".png"}`;
  const up = await db.storage.from("assets").upload(photoPath, bytes, { contentType: mime });
  if (up.error) fail(`Could not upload the photo: ${up.error.message}`);
  const cut = await cutoutPng(bytes);
  let cutoutPath: string | null = null;
  if (cut) {
    cutoutPath = `${ws}/cutouts/${randomUUID()}.png`;
    const stored = await db.storage.from("assets").upload(cutoutPath, cut.png, { contentType: "image/png" });
    if (stored.error) fail(`Could not upload the cutout: ${stored.error.message}`);
  }
  const asset = await db
    .from("assets")
    .insert({
      workspace_id: ws,
      bucket: "assets",
      storage_path: photoPath,
      kind: "image",
      mime,
      size_bytes: bytes.byteLength,
      description: "Flannel long pajama set: red long-sleeve top with \"it's nice to be naughty\" print and red-and-white plaid trousers.",
      cutout_path: cutoutPath,
      tags: cut ? { backdrop: cut.backdrop } : { cutout: false },
    })
    .select("id")
    .single();
  if (asset.error) fail(`Could not save the photo: ${asset.error.message}`);
  console.log(`Product photo ${asset.data.id}: ${cut ? `cutout ${cut.width}x${cut.height}` : "no cutout (drawn as a photo, not blended)"}`);

  // A campaign with a lead post (Instagram) and a Facebook post: the 1:1, 4:5 and 1.91:1 sizes.
  const campaign = await db
    .from("campaigns")
    .insert({ workspace_id: ws, name: "Holiday Gift Event", audience: "Women shopping for themselves or as gifts", objective: "promotion", languages: ["en"], channels: ["instagram", "facebook"], desired_action: "buy", status: "generating" })
    .select("id")
    .single();
  if (campaign.error) fail(`Could not create the campaign: ${campaign.error.message}`);
  // The live test campaign's words (a pajama set at 30% off for the holidays).
  const words = { headline: "One for her. One for you.", subline: "30% off all pajama sets, now to Dec 25, 2026", cta: "Shop the event", badge: "30% off" };
  const caption = "POV: you're wrapping a gift, and the pajama sets keep winking at you. One for her, one for you? No judgment. Enjoy 30% off all pajama sets from December 1 to December 25, 2026.";
  const posts = await db
    .from("post_variants")
    .insert(
      (["instagram", "facebook"] as const).map((channel) => ({
        workspace_id: ws,
        campaign_id: campaign.data.id,
        channel,
        language: "en",
        headline: words.headline,
        caption,
        cta: words.cta,
        slides: [],
        asset_id: asset.data.id,
        review_state: "designing" as const,
        checked_at: new Date().toISOString(),
        statements_checked_at: new Date().toISOString(),
        image_text: words,
      })),
    )
    .select("id, channel");
  if (posts.error) fail(`Could not create the posts: ${posts.error.message}`);
  const lead = posts.data.find((post) => post.channel === "instagram")!;

  // The lead's design job, with real models, as a tick runs it.
  const since = new Date().toISOString();
  const started = Date.now();
  const job = await db
    .from("jobs")
    .insert({ workspace_id: ws, type: "design_post", payload: { post_id: lead.id, campaign_id: campaign.data.id } as never, status: "running", locked_at: new Date().toISOString(), attempts: 1 })
    .select("*")
    .single();
  if (job.error) fail(`Could not queue the job: ${job.error.message}`);
  console.log("Running design_post with real models (a few minutes)...");
  try {
    await handlers.design_post({ db: db as never, job: job.data as Job, deadline: Date.now() + 290_000 });
  } catch (error) {
    console.log(`The job threw: ${error instanceof Error ? error.message : String(error)}`);
  }
  await db.from("jobs").update({ status: "done" }).eq("id", job.data.id);
  console.log(`Job took ${Math.round((Date.now() - started) / 1000)} s`);

  const calls = await db.from("ai_calls").select("task, provider, model, status, latency_ms, cost_usd, error, created_at").eq("workspace_id", ws).gte("created_at", since).order("created_at");
  console.log("\nAI calls:");
  let total = 0;
  for (const call of calls.data ?? []) {
    total += Number(call.cost_usd ?? 0);
    const cost = call.cost_usd === null ? "-" : `$${Number(call.cost_usd).toFixed(3)}`;
    console.log(`  ${call.task.padEnd(16)} ${`${call.provider}:${call.model}`.padEnd(40)} ${call.status.padEnd(14)} ${`${call.latency_ms ?? "-"} ms`.padEnd(10)} ${cost}${call.error && call.task !== "ai_post" ? `  ${call.error.slice(0, 160)}` : ""}`);
  }
  console.log(`  total cost: $${total.toFixed(3)}`);

  const design = await db.from("designs").select("scene, template_key").eq("post_variant_id", lead.id).single();
  if (design.error) fail(`No design was saved: ${design.error.message}`);
  const doc = readDesign(design.data.scene, design.data.template_key as never);
  const fallback = (calls.data ?? []).filter((call) => call.task === "ai_post").pop();
  console.log(doc.aiPost ? `\nAI post KEPT (sizes: ${Object.keys(doc.aiPost.frames).join(", ")})` : `\nAI post NOT kept: ${fallback?.error ?? "no reason noted (switched off?)"}; the art director's design stays.`);

  // Every size drawn on the server, as the review and the export draw it.
  mkdirSync(OUT, { recursive: true });
  const row = await db.from("post_variants").select("*").eq("id", lead.id).single();
  if (row.error) fail(`Could not read the lead: ${row.error.message}`);
  const drawing = await postDrawing(db as never, row.data);
  console.log("\nPNG files:");
  for (const frame of drawing.frames) {
    const png = await renderOnServer(frame.scene, drawing.images, { type: "png", pixelRatio: 2 });
    const file = resolve(OUT, `${lead.id}-${frame.ratio.replace(/[:.]/g, "-")}${doc.aiPost ? "-ai" : "-layout"}.png`);
    writeFileSync(file, png);
    console.log(`  ${frame.ratio}: ${file}`);
  }
  console.log(`\nWorkspace ${ws} (local database only) is left for inspection.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exit(1);
});
