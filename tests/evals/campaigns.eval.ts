import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentInput, embedTexts } from "@/lib/ai/embed";
import { PermanentJobError } from "@/lib/jobs/errors";
import { handlers } from "@/lib/jobs/handlers";
import type { Job } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "../rls/clients";

/**
 * Ten fixture campaigns through the real models (pnpm test:evals). For each:
 * every post is written, no number, price, date or link appears without a
 * matching fact, and every detail deliberately left out of the facts is
 * flagged on every post. It spends a few dozen free-tier calls.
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
}

const FIXTURES: Fixture[] = [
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

async function seed(fixture: Fixture) {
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
    .insert(fixture.facts.map((fact) => ({ workspace_id: ws, source_id: source.data.id, chunk_id: chunk.data.id, ...fact }) as never));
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
  for (let round = 0; round < 60; round++) {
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
    });
    if (error) throw error;
    await park();
    await drain();

    const [campaign, posts, flags] = await Promise.all([
      db.from("campaigns").select("status").eq("id", id).single(),
      db.from("post_variants").select("id, language, channel, headline, caption, cta, slides").eq("campaign_id", id),
      db.from("flags").select("kind, field, detail, post_variant_id").eq("campaign_id", id),
    ]);
    expect(campaign.data?.status).toBe("ready");
    expect(posts.data).toHaveLength(fixture.languages.length * fixture.channels.length);

    // No number, price, date or link without a matching fact.
    const unbacked = (flags.data ?? []).filter(
      (flag) => flag.kind === "unverified_claim" && (flag.detail as { kind?: string }).kind !== "statement",
    );
    expect(unbacked.map((flag) => flag.field)).toEqual([]);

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
  }, 300_000);
});
