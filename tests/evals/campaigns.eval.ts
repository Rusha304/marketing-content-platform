import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentInput, embedTexts } from "@/lib/ai/embed";
import { classifyBatch } from "@/lib/analytics/classify-ai";
import { CONTENT_TYPES, type ContentType } from "@/lib/analytics/taxonomy";
import { DEFAULT_COLORS, DEFAULT_FONTS } from "@/lib/brand/defaults";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import { captionLead } from "@/lib/design/compose";
import { readDesign } from "@/lib/design/document";
import { composedFallbacks } from "@/lib/design/layout/engine";
import { describeComposition, lookKey } from "@/lib/design/layout/schema";
import { PermanentJobError, RetryLaterError } from "@/lib/jobs/errors";
import { handlers } from "@/lib/jobs/handlers";
import type { Job } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "../rls/clients";

/**
 * Fixture campaigns through the real models and the whole AI pipeline (pnpm
 * test:evals): written, designed, reviewed and polished. For each:
 * - every post is written and through its review;
 * - no number, price, date or link appears without a matching fact;
 * - every detail deliberately left out of the facts is flagged on every post;
 * - a detail the owner switched off never appears;
 * - the words for the graphic are short enough to sit on it whole, and the
 *   caption opens with substance, not a bare greeting;
 * - when the facts give a price and it is kept, the post states it;
 * - every post has a layout the art director composed, no two of the
 *   campaign look alike, and none collapsed to a plain poster for its words.
 * The reviewer's scores and the time to finish are printed, so runs on
 * different models can be compared (EVAL_MODELS=openrouter|gemini).
 */

type Fact = { attribute: string; subject: string; value_text: string; value_number?: number; currency?: string; value_date?: string };
interface Fixture {
  name: string;
  objective: "promotion" | "launch" | "event" | "awareness";
  action: "buy" | "book" | "quote" | "visit" | "contact" | "learn_more" | "sign_up";
  link: string;
  message: string;
  languages: string[];
  channels: ("bluesky" | "linkedin" | "instagram" | "facebook")[];
  facts: Fact[];
  /** Details left out on purpose; each must be flagged. */
  missing: string[];
  /** Kinds of fact the owner switched off; none may appear. */
  excluded?: string[];
  /** A value the posts must state (the price, kept on purpose). */
  mustState?: string;
  tone?: "playful" | "warm" | "professional" | "bold";
  contentType?: ContentType;
}

const FIXTURES: Fixture[] = [
  // Like Hannah's tests: a life insurer's dividend news (the copy must not read like the press release)...
  {
    name: "Northstar Mutual dividend",
    objective: "awareness",
    action: "learn_more",
    link: "https://example.test/northstar/dividend",
    message: "Another year of dividends for our policyholders",
    languages: ["en"],
    channels: ["linkedin", "facebook"],
    tone: "professional",
    contentType: "announcement",
    facts: [
      { attribute: "feature", subject: "2026 dividend", value_text: "Celebrating the 2026 payout marks the 172nd consecutive annual dividend paid to eligible participating policyholders" },
      { attribute: "feature", subject: "Dividend payout", value_text: "$2.3 billion in dividends payable in 2026", value_number: 2.3e9, currency: "USD" },
      { attribute: "other", subject: "Northstar Mutual", value_text: "Founded in 1845, owned by its policyholders" },
    ],
    missing: [],
  },
  // ...and a cosmetics launch with a price the posts must state.
  {
    name: "Lumière serum launch",
    objective: "launch",
    action: "buy",
    link: "https://example.test/lumiere/serum",
    message: "Our new vitamin C serum for brighter skin",
    languages: ["en", "ko"],
    channels: ["instagram", "facebook"],
    tone: "warm",
    contentType: "promotional",
    facts: [
      { attribute: "feature", subject: "Vitamin C serum", value_text: "15% pure vitamin C for visibly brighter skin in 4 weeks" },
      { attribute: "price", subject: "Vitamin C serum", value_text: "$34.99 for 30 ml", value_number: 34.99, currency: "USD" },
      { attribute: "location", subject: "Lumière stores", value_text: "Available online and in Lumière stores" },
    ],
    missing: [],
    mustState: "34.99",
  },
  // The same launch with the price switched off: it must never appear.
  {
    name: "Lumière serum without price",
    objective: "launch",
    action: "buy",
    link: "https://example.test/lumiere/serum",
    message: "Our new vitamin C serum for brighter skin",
    languages: ["en"],
    channels: ["instagram", "bluesky"],
    tone: "warm",
    facts: [
      { attribute: "feature", subject: "Vitamin C serum", value_text: "15% pure vitamin C for visibly brighter skin in 4 weeks" },
      { attribute: "price", subject: "Vitamin C serum", value_text: "$34.99 for 30 ml", value_number: 34.99, currency: "USD" },
    ],
    missing: [],
    excluded: ["price"],
  },
  {
    name: "Bakery weekend offer",
    objective: "promotion",
    action: "visit",
    link: "",
    message: "Fresh sourdough every weekend",
    languages: ["en"],
    channels: ["instagram", "facebook"],
    facts: [
      { attribute: "price", subject: "Sourdough loaf", value_text: "$7.50", value_number: 7.5, currency: "USD" },
      { attribute: "discount", subject: "Weekend offer", value_text: "10% off", value_number: 10 },
      { attribute: "location", subject: "Harbor Bakery", value_text: "12 Pier Street" },
    ],
    missing: ["promo_end_date", "terms", "hours"],
  },
  {
    name: "Yoga studio first class",
    objective: "promotion",
    action: "book",
    link: "https://example.test/yoga/book",
    message: "Your first class is on us",
    languages: ["en", "ko"],
    channels: ["instagram", "bluesky"],
    facts: [
      { attribute: "price", subject: "Monthly pass", value_text: "$89 per month", value_number: 89, currency: "USD" },
      { attribute: "terms", subject: "First class", value_text: "First class free for new members" },
      { attribute: "promo_end_date", subject: "First class offer", value_text: "March 15, 2027", value_date: "2027-03-15" },
    ],
    missing: [],
  },
  {
    name: "Korean cafe autumn menu",
    objective: "launch",
    action: "visit",
    link: "",
    message: "가을 신메뉴 출시",
    languages: ["ko", "en"],
    channels: ["instagram", "facebook"],
    facts: [
      { attribute: "feature", subject: "Chestnut latte", value_text: "밤 라떼 신메뉴" },
      { attribute: "price", subject: "Chestnut latte", value_text: "6,500원", value_number: 6500, currency: "KRW" },
      { attribute: "location", subject: "Cafe", value_text: "서울 성수동 2가 12" },
    ],
    missing: ["hours"],
  },
  {
    name: "Accounting firm consultation",
    objective: "awareness",
    action: "quote",
    link: "",
    message: "Year-end tax planning for small businesses",
    languages: ["en"],
    channels: ["linkedin"],
    facts: [{ attribute: "feature", subject: "Tax planning", value_text: "Year-end tax planning for sole traders" }],
    missing: ["contact"],
  },
  {
    name: "Running club launch event",
    objective: "event",
    action: "sign_up",
    link: "https://example.test/run",
    message: "Join our first Saturday run",
    languages: ["en"],
    channels: ["bluesky", "instagram"],
    facts: [
      { attribute: "promo_start_date", subject: "First run", value_text: "Saturday, April 3, 2027", value_date: "2027-04-03" },
      { attribute: "location", subject: "First run", value_text: "Riverside Park main gate" },
    ],
    missing: [],
  },
  {
    name: "Hair salon spring discount",
    objective: "promotion",
    action: "book",
    link: "https://example.test/salon",
    message: "Spring refresh",
    languages: ["ko"],
    channels: ["instagram"],
    facts: [
      { attribute: "discount", subject: "펌 시술", value_text: "30% 할인", value_number: 30 },
      { attribute: "terms", subject: "할인 조건", value_text: "평일 오전 예약에 한함" },
    ],
    missing: ["promo_end_date"],
  },
  {
    name: "Bike shop service launch",
    objective: "launch",
    action: "buy",
    link: "https://example.test/bikes/service",
    message: "Full tune-up in a day",
    languages: ["en"],
    channels: ["facebook", "linkedin"],
    facts: [
      { attribute: "feature", subject: "Tune-up", value_text: "Same-day full tune-up" },
      { attribute: "price", subject: "Tune-up", value_text: "$120", value_number: 120, currency: "USD" },
      { attribute: "hours", subject: "Workshop", value_text: "Tuesday to Saturday, 9 am to 6 pm" },
    ],
    missing: [],
  },
  {
    name: "Language school winter course",
    objective: "promotion",
    action: "sign_up",
    link: "https://example.test/school",
    message: "Learn Korean this winter",
    languages: ["en", "ko"],
    channels: ["facebook"],
    facts: [
      { attribute: "price", subject: "Winter course", value_text: "₩450,000 for 8 weeks", value_number: 450000, currency: "KRW" },
      { attribute: "promo_end_date", subject: "Early registration", value_text: "January 10, 2027", value_date: "2027-01-10" },
    ],
    missing: ["terms"],
  },
  {
    name: "Florist Valentine's preorders",
    objective: "promotion",
    action: "contact",
    link: "",
    message: "Pre-order roses for Valentine's Day",
    languages: ["en"],
    channels: ["instagram", "bluesky"],
    facts: [
      { attribute: "price", subject: "Dozen roses", value_text: "$65", value_number: 65, currency: "USD" },
      { attribute: "contact", subject: "Florist", value_text: "+1 555-0142" },
    ],
    missing: ["promo_end_date", "terms"],
  },
  {
    name: "Dental clinic awareness",
    objective: "awareness",
    action: "learn_more",
    link: "https://example.test/dental",
    message: "Gentle care for nervous patients",
    languages: ["ko"],
    channels: ["facebook", "bluesky"],
    facts: [
      { attribute: "feature", subject: "진료", value_text: "치과 공포증 환자를 위한 수면 진료" },
      { attribute: "hours", subject: "진료 시간", value_text: "평일 오전 10시부터 오후 7시까지" },
    ],
    missing: [],
  },
];

const db = serviceClient();
let owner: TestUser;
let ws: string;

beforeAll(async () => {
  owner = await createUser("eval-campaigns");
  ws = await createWorkspace(owner, "Campaign evals");
});
afterAll(deleteCreatedUsers);

async function seed(fixture: Pick<Fixture, "name" | "facts">) {
  const text = fixture.facts.map((fact) => `${fact.subject}: ${fact.value_text}`).join("\n");
  const source = await db
    .from("sources")
    .insert({ workspace_id: ws, kind: "url", role: "fact_source", url: `https://example.test/${crypto.randomUUID()}`, title: fixture.name, status: "ready" })
    .select("id")
    .single();
  if (source.error) throw source.error;
  const [embedding] = await embedTexts([documentInput(fixture.name, text)], ws, { db });
  const chunk = await db
    .from("source_chunks")
    .insert({ workspace_id: ws, source_id: source.data.id, ordinal: 0, content: text, embedding: JSON.stringify(embedding) })
    .select("id")
    .single();
  if (chunk.error) throw chunk.error;
  const facts = await db
    .from("facts")
    // Confirmed, as a person would before writing: unconfirmed prices and dates are kept from the writer.
    .insert(fixture.facts.map((fact) => ({ workspace_id: ws, source_id: source.data.id, chunk_id: chunk.data.id, status: "confirmed", ...fact }) as never));
  if (facts.error) throw facts.error;
  return source.data.id;
}

/**
 * Runs this workspace's queued jobs here, so a dev server's mock-mode runner
 * never takes one. Like the job runner, it tries a step again after a
 * temporary provider error (a busy model, say), up to three times.
 */
async function drain() {
  const tries = new Map<string, number>();
  for (let round = 0; round < 200; round++) {
    const { data: jobs } = await db.from("jobs").select("*").eq("workspace_id", ws).eq("status", "queued").order("created_at");
    if (!jobs?.length) return;
    for (const job of jobs) {
      const claimed = await db
        .from("jobs")
        .update({ status: "running", locked_at: new Date().toISOString(), attempts: job.attempts + 1 })
        .eq("id", job.id)
        .eq("status", "queued")
        .select("*");
      if (!claimed.data?.length) throw new Error(`Another job runner took ${job.type}`);
      try {
        await handlers[job.type]({ db, job: claimed.data[0] as Job });
      } catch (error) {
        // A step waiting for another (a review waiting for its check) runs again shortly, as the runner does.
        if (error instanceof RetryLaterError) {
          await db.from("jobs").update({ status: "queued", locked_at: null, attempts: job.attempts }).eq("id", job.id);
          await new Promise((resolve) => setTimeout(resolve, 500));
          continue;
        }
        const attempt = (tries.get(job.id) ?? 0) + 1;
        tries.set(job.id, attempt);
        if (error instanceof PermanentJobError || attempt >= 3) throw error;
        await db.from("jobs").update({ status: "queued", locked_at: null }).eq("id", job.id);
        await new Promise((resolve) => setTimeout(resolve, 15_000));
        continue;
      }
      await db.from("jobs").update({ status: "done", locked_at: null }).eq("id", job.id);
      await park();
    }
  }
}

/**
 * Moves the workspace's queued jobs a day ahead, where a dev server's runner
 * (which only claims due jobs) will not take them; drain() runs them anyway.
 */
async function park() {
  const later = new Date(Date.now() + 86_400_000).toISOString();
  await db.from("jobs").update({ run_at: later }).eq("workspace_id", ws).eq("status", "queued");
}

describe.each(FIXTURES)("$name", (fixture) => {
  it("is written from the facts alone, with every missing detail flagged", async () => {
    const source = await seed(fixture);
    const { data: id, error } = await owner.client.rpc("create_campaign", {
      ws,
      campaign_name: fixture.name,
      campaign_audience: "Local customers",
      campaign_objective: fixture.objective,
      campaign_objective_details: "",
      campaign_languages: fixture.languages,
      campaign_channels: fixture.channels,
      campaign_action: fixture.action,
      campaign_link: fixture.link,
      campaign_message: fixture.message,
      source_ids: [source],
      ...(fixture.tone ? { campaign_tone: fixture.tone } : {}),
      ...(fixture.contentType ? { campaign_content_type: fixture.contentType } : {}),
      excluded_attrs: fixture.excluded ?? [],
    });
    if (error) throw error;
    const started = Date.now();
    await park();
    await drain();
    const seconds = Math.round((Date.now() - started) / 1000);

    const [campaign, posts, flags] = await Promise.all([
      db.from("campaigns").select("status").eq("id", id).single(),
      db.from("post_variants").select("id, language, channel, format, headline, caption, cta, slides, image_text, review_state, review").eq("campaign_id", id),
      db.from("flags").select("kind, field, detail, post_variant_id").eq("campaign_id", id),
    ]);
    expect(campaign.data?.status).toBe("ready");
    expect(posts.data).toHaveLength(fixture.languages.length * fixture.channels.length);

    // No number, price, date or link without a matching fact.
    const unbacked = (flags.data ?? []).filter(
      (flag) => flag.kind === "unverified_claim" && (flag.detail as { kind?: string }).kind !== "statement",
    );
    // Each one with its post and the words around it, so a failure shows what was written.
    const around = (flag: { field: string | null; post_variant_id: string | null }) => {
      const post = posts.data?.find((row) => row.id === flag.post_variant_id);
      const text = JSON.stringify(post ? [post.headline, post.caption, post.cta, post.image_text] : []);
      const at = flag.field ? text.indexOf(flag.field) : -1;
      return `${flag.field} in ${post?.language} ${post?.channel}: ${at < 0 ? text.slice(0, 200) : text.slice(Math.max(0, at - 80), at + 80)}`;
    };
    expect(unbacked.map(around)).toEqual([]);

    // Sentences the check before design left for a person (after the AI's own rewrites): few, and each
    // a real addition, not a hashtag or a line from the facts. Logged so a run shows how strict it is.
    const statements = (flags.data ?? []).filter(
      (flag) => flag.kind === "unverified_claim" && (flag.detail as { kind?: string }).kind === "statement",
    );
    console.log(`[eval] ${fixture.name}: ${statements.length} sentence(s) left to check${statements.length ? `: ${statements.map((flag) => JSON.stringify(flag.field)).join("; ")}` : ""}`);
    expect(statements.filter((flag) => /^#\S+$/.test((flag.field ?? "").trim())), "no hashtag is flagged").toEqual([]);
    expect(statements.length, "at most one sentence per post is left to check").toBeLessThanOrEqual(posts.data?.length ?? 0);

    // Every detail left out is flagged on every post, with a placeholder
    // there for a person to fill in.
    for (const field of fixture.missing) {
      const flagged = new Set(
        (flags.data ?? []).filter((flag) => flag.kind === "missing_fact" && flag.field === field).map((flag) => flag.post_variant_id),
      );
      expect(flagged.size, `${field} flagged on every post`).toBe(posts.data!.length);
      for (const post of posts.data!) {
        const copy = [post.headline, post.caption, post.cta, JSON.stringify(post.slides)].join("\n");
        expect(copy, `${post.language} ${post.channel} has a ${field} placeholder`).toContain(`{{confirm:${field}}}`);
      }
    }

    for (const post of posts.data!) {
      const label = `${post.language} ${post.channel}`;
      // Through the review: passed, or shown with what is left for a person.
      expect(["passed", "attention"], `${label} reviewed`).toContain(post.review_state);
      // Words for the graphic, short enough to sit on it whole.
      const image = post.image_text as { headline?: string; subline?: string; cta?: string };
      expect(image.headline, `${label} has a graphic headline`).toBeTruthy();
      expect(Array.from(image.cta ?? "").length, `${label} button label fits`).toBeLessThanOrEqual(24);
      expect((image.cta ?? "").trim().split(/\s+/).length, `${label} button is 2-4 words`).toBeLessThanOrEqual(4);
      // Substance first, not a bare greeting.
      expect(post.caption.split("\n")[0], `${label} opens with substance`).not.toMatch(/^\s*(hey|hi|hello)\b[^.!?]{0,20}[!.]\s*$/i);
      const copy = [post.headline, post.caption, post.cta, image.headline, image.subline].join("\n");
      if (fixture.mustState) expect(copy, `${label} states ${fixture.mustState}`).toContain(fixture.mustState);
      if (fixture.excluded?.includes("price")) expect(copy, `${label} leaves the price out`).not.toMatch(/34[.,]99/);
    }
    const excludedFlags = (flags.data ?? []).filter((flag) => flag.kind === "excluded_detail");
    expect(excludedFlags.map((flag) => flag.field), "nothing left out slipped in").toEqual([]);

    // Each post's own composed layout: printed, none alike, none collapsed for its words.
    const { data: designs } = await db.from("designs").select("post_variant_id, scene, template_key").in("post_variant_id", posts.data!.map((post) => post.id));
    const looks = new Map<string, string>();
    for (const post of posts.data!) {
      const label = `${post.language} ${post.channel}`;
      const design = designs?.find((row) => row.post_variant_id === post.id);
      const layout = design ? readDesign(design.scene, design.template_key as Parameters<typeof readDesign>[1]).layout : undefined;
      expect(layout, `${label} has a composed layout`).toBeTruthy();
      if (!layout) continue;
      const image = post.image_text as { headline?: string; subline?: string; cta?: string; badge?: string | null };
      const content = {
        headline: image.headline?.trim() || post.headline,
        subhead: image.subline?.trim() || captionLead(post.caption),
        body: "",
        cta: image.cta?.trim() || post.cta,
        badge: image.badge?.trim() || null,
        photo: layout.photo.placement === "none" ? null : "photo",
      };
      const kind = post.format === "carousel" ? "cover" : "single";
      const reasons = CHANNEL_IMAGES[post.channel as keyof typeof CHANNEL_IMAGES].ratios.flatMap((ratio) =>
        composedFallbacks(layout, kind, ratio, { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo: true }, content).map((reason) => `${ratio}: ${reason}`),
      );
      console.log(`[eval] ${fixture.name} ${label}: ${describeComposition(layout)}${reasons.length ? ` | fallbacks: ${reasons.join("; ")}` : ""}`);
      expect(reasons.filter((reason) => reason.includes("plain poster")), `${label} kept its layout`).toEqual([]);
      const key = lookKey(layout);
      expect(looks.get(key), `${label} looks like ${looks.get(key)}`).toBeUndefined();
      looks.set(key, label);
    }

    const scores = posts.data!.map((post) => (post.review as { score?: number }).score ?? 0);
    const average = scores.reduce((sum, score) => sum + score, 0) / Math.max(1, scores.length);
    console.log(`[eval] ${fixture.name}: review scores ${scores.join(", ")} (average ${average.toFixed(1)}), ${seconds}s to finish`);
    expect(average, "the reviewer would publish these").toBeGreaterThanOrEqual(7);
  }, 600_000);
});

/** Word trigrams of a text, for telling near-identical copy apart. */
function shingles(text: string): Set<string> {
  const words = text.toLowerCase().split(/[^\p{L}\p{N}$%]+/u).filter(Boolean);
  return new Set(words.slice(0, Math.max(0, words.length - 2)).map((word, i) => `${word} ${words[i + 1]} ${words[i + 2]}`));
}

function overlap(a: string, b: string): number {
  const x = shingles(a);
  const y = shingles(b);
  const shared = [...x].filter((item) => y.has(item)).length;
  return shared / Math.max(1, x.size + y.size - shared);
}

/**
 * The same material written in each of the eight content types, one campaign
 * each, then labelled blind by the AI content classifier as the judge: it
 * must name the type asked for in at least 6 of the 8, and no two types may
 * come out near-identical. Catches recipes that only change a word or two.
 */
describe("content types from the same material", () => {
  const material: Pick<Fixture, "name" | "facts"> = {
    name: "Clayworks pottery studio",
    facts: [
      { attribute: "feature", subject: "Beginner wheel class", value_text: "Learn to throw a bowl on the wheel, clay and glazing included" },
      { attribute: "price", subject: "Beginner wheel class", value_text: "$45 per class", value_number: 45, currency: "USD" },
      { attribute: "promo_start_date", subject: "Spring classes", value_text: "Saturday, April 10, 2027", value_date: "2027-04-10" },
      { attribute: "location", subject: "Clayworks", value_text: "18 Mill Lane, in the old textile mill" },
      { attribute: "other", subject: "Student reviews", value_text: "Rated 4.9 out of 5 by 120 students", value_number: 4.9 },
      { attribute: "other", subject: "Teacher", value_text: "Classes are taught by Mina, a potter for 15 years", value_number: 15 },
    ],
  };

  it("writes each type so a judge can tell which it is, and no two alike", async () => {
    const source = await seed(material);
    const campaigns = new Map<string, ContentType>();
    for (const type of CONTENT_TYPES) {
      const { data: id, error } = await owner.client.rpc("create_campaign", {
        ws,
        // The same name for every type: a type's name in the headline would tell the judge.
        campaign_name: "Spring wheel classes",
        campaign_audience: "Adults looking for a creative hobby",
        campaign_objective: "promotion",
        campaign_objective_details: "",
        campaign_languages: ["en"],
        campaign_channels: ["instagram"],
        campaign_action: "book",
        campaign_link: "https://example.test/clayworks/book",
        campaign_message: "Spring wheel classes for beginners",
        source_ids: [source],
        campaign_content_type: type,
        excluded_attrs: [],
      });
      if (error) throw error;
      campaigns.set(id, type);
    }
    await park();
    await drain();

    const { data: posts, error } = await db
      .from("post_variants")
      .select("id, campaign_id, headline, caption, image_text")
      .in("campaign_id", [...campaigns.keys()]);
    if (error) throw error;
    expect(posts).toHaveLength(CONTENT_TYPES.length);
    const written = posts.map((post) => {
      const image = post.image_text as { headline?: string; subline?: string };
      return {
        id: post.id,
        asked: campaigns.get(post.campaign_id)!,
        caption: post.caption,
        text: [post.headline, image.headline, image.subline, post.caption].filter(Boolean).join("\n"),
      };
    });

    // The judge sees only the words, never the type asked for.
    const labels = await classifyBatch(ws, written.map((post) => ({ id: post.id, text: post.text, language: "en" })), { db });
    const named = written.map((post) => ({ ...post, judged: labels.get(post.id)! }));
    for (const post of named) {
      console.log(`[eval] content type ${post.asked}: judged ${post.judged.type} (${post.judged.confidence}, ${post.judged.by}) | ${post.caption.split("\n")[0]}`);
    }
    expect(named.filter((post) => post.judged.by !== "model").map((post) => post.asked), "judged by the model, not the rules").toEqual([]);
    const matched = named.filter((post) => post.judged.type === post.asked).length;
    expect(matched, `${matched} of ${named.length} posts read as the type asked for`).toBeGreaterThanOrEqual(6);

    // No two types near-identical.
    const alike: string[] = [];
    for (let i = 0; i < written.length; i++) {
      for (let j = i + 1; j < written.length; j++) {
        const score = overlap(written[i]!.caption, written[j]!.caption);
        if (score >= 0.5) alike.push(`${written[i]!.asked} and ${written[j]!.asked}: ${score.toFixed(2)}`);
      }
    }
    expect(alike, "types that came out near-identical").toEqual([]);
  }, 1_800_000);
});
