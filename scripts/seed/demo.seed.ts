import { expect, it } from "vitest";
import { documentInput, EMBEDDING_DIMENSIONS } from "@/lib/ai/embed";
import { mockEmbedding } from "@/lib/ai/mock";
import { mockAccount } from "@/lib/accounts/save";
import { DEFAULT_COLORS } from "@/lib/brand/defaults";
import type { Database } from "@/lib/db/types";
import { demoPassword } from "@/lib/auth/mock";
import { encrypt } from "@/lib/security/crypto";
import { addMember, createWorkspace, serviceClient, type TestUser } from "@/tests/rls/clients";
import { check, deleteWorkspaces, drain, ensureUser, keepWorkspacesWithRealAccounts, must, ownedWorkspaces, publishedEarlier, seoulAt } from "./demo-helpers";

// The local demo: pnpm seed:demo (docs/demo.md). It runs as a vitest test so
// it shares the RLS tests' setup, which loads .env.local, forces mock AI and
// mock channels, and refuses any database that is not local.
//
// Running it again gives the same demo: the two accounts are reused, and the
// workspace they own is deleted and built again from the start.
// SEED_REMOVE=1 pnpm seed:demo removes the accounts and the workspace instead.

const OWNER_EMAIL = "demo-owner@example.test";
const REVIEWER_EMAIL = "demo-reviewer@example.test";
// LOCAL DATABASE ONLY. Anyone who reads this file knows it.
const PASSWORD = "demo-password-123";
const WORKSPACE = "Harbor Bakery (demo)";
/**
 * People who sign in through the demo Google and Microsoft (Login > "Continue
 * with Google (demo)"). Their passwords come from AUTH_MOCK_SECRET, so only the
 * demo provider can sign them in.
 */
const SSO_PEOPLE = [
  // An owner who signs in through the provider, so a sign-in policy can be saved without shutting the saver out.
  { name: "Hana Park", email: "hana@harbor-bakery.example.test", provider: "google", domain: "harbor-bakery.example.test", tenant: null, role: "owner" },
  { name: "Mina Seo", email: "mina@harbor-bakery.example.test", provider: "google", domain: "harbor-bakery.example.test", tenant: null, role: "editor" },
  {
    name: "Daniel Kim",
    email: "daniel@harbor-bakery.example.test",
    provider: "azure",
    domain: "harbor-bakery.example.test",
    tenant: "3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
    role: "reviewer",
  },
] as const;
const TIME_ZONE = "Asia/Seoul";

type Channel = Database["public"]["Enums"]["channel"];
type FactSeed = Pick<
  Database["public"]["Tables"]["facts"]["Insert"],
  "attribute" | "subject" | "value_text" | "value_number" | "currency" | "value_date"
>;

const BRAND = {
  colors: { ...DEFAULT_COLORS, primary: "#7c2d12", secondary: "#a16207", accent: "#0e7490", background: "#fffbeb", text: "#1c1917" },
  fonts: { heading: "black-han-sans", body: "gowun-dodum" },
  voice: "Warm, neighbourly and plain. Short sentences. Talk about the bread, not about us. No exclamation marks.",
};

// The spring offer's facts. The end date is left out on purpose: generation
// flags it as a missing detail, and the seed supplies it the way a person would.
const FACTS: FactSeed[] = [
  { attribute: "price", subject: "Sourdough loaf", value_text: "₩6,500", value_number: 6500, currency: "KRW" },
  { attribute: "discount", subject: "Spring bread week", value_text: "20% off", value_number: 20 },
  { attribute: "terms", subject: "Spring bread week", value_text: "Pre-orders only, picked up in store" },
  { attribute: "contact", subject: "Harbor Bakery", value_text: "hello@harbor-bakery.example.test" },
];

// A flyer printed with the wrong discount: the fact check finds it disagrees
// with the menu, and the Facts page shows the two side by side.
const FLYER_FACTS: FactSeed[] = [
  { attribute: "discount", subject: "Spring bread week", value_text: "25% off", value_number: 25 },
];

/** What a person types for each missing detail, in each language. */
const SUPPLIED: Record<string, { texts: Record<string, string>; date?: string }> = {
  promo_end_date: {
    texts: { en: "April 30, 2027", ko: "2027년 4월 30일", ja: "2027年4月30日", es: "30 de abril de 2027" },
    date: "2027-04-30",
  },
};

const CAMPAIGN = {
  campaign_name: "Spring bread week",
  campaign_audience: "Neighbours and office workers around Mangwon market, Seoul",
  campaign_objective: "promotion",
  campaign_objective_details: "",
  campaign_languages: ["en", "ko", "ja", "es"],
  campaign_channels: ["bluesky", "linkedin", "instagram", "facebook"],
  campaign_action: "learn_more",
  campaign_link: "https://harbor-bakery.example.test/spring",
  campaign_message: "Fresh sourdough from the harbor, baked every morning",
} as const;

// Tips against something fun, from one brief, in three languages on Instagram and
// Facebook: six posts an arm, enough for the readout (five mature items each).
const EXPERIMENT = {
  experiment_name: "Morning bread: tips or fun?",
  arm_types: ["informative", "entertaining"],
  arm_names: ["Morning bread: Informative", "Morning bread: Entertaining"],
  campaign_audience: CAMPAIGN.campaign_audience,
  campaign_objective: "awareness",
  campaign_objective_details: "",
  campaign_languages: ["en", "ko", "ja"],
  campaign_channels: ["instagram", "facebook"],
  campaign_action: "learn_more",
  campaign_link: "https://harbor-bakery.example.test/bread",
  campaign_message: "How our sourdough gets its crust, every morning at five",
} as const;

const removing = process.env.SEED_REMOVE === "1";

it.skipIf(removing)("creates the demo workspace", async () => {
  const service = serviceClient();

  // 1. The two accounts, reused when they exist, and a clean slate, except a
  // workspace holding a real connected account: that one is kept and renamed.
  const owner = await ensureUser(service, OWNER_EMAIL, PASSWORD);
  const reviewer = await ensureUser(service, REVIEWER_EMAIL, PASSWORD);
  const previous = await ownedWorkspaces(service, [owner.id, reviewer.id]);
  const kept = await keepWorkspacesWithRealAccounts(service, previous);
  await deleteWorkspaces(service, previous.filter((id) => !kept.includes(id)));

  // 2. The workspace, its time zone and the reviewer.
  const ws = await createWorkspace(owner, WORKSPACE);
  must(
    await owner.client.from("workspaces").update({ timezone: TIME_ZONE }).eq("id", ws).select("id").single(),
    "set the workspace's time zone",
  );
  await addMember(owner, ws, reviewer, "reviewer");

  // 3. The brand kit, saved by the owner.
  check(
    await owner.client.rpc("save_brand_kit", { ws, kit_colors: BRAND.colors, kit_fonts: BRAND.fonts, kit_voice_notes: BRAND.voice }),
    "save the brand kit",
  );

  // 4. A ready fact source: one embedded chunk and its confirmed facts, checked a second way.
  const source = await factSource(service, ws, {
    title: "Harbor Bakery spring menu",
    url: "https://harbor-bakery.example.test/menu",
    facts: FACTS,
    status: "confirmed",
  });
  await queueCheck(service, ws, source);

  // 5. The campaign, created by the owner and written by the mock models.
  const campaign = must(
    await owner.client.rpc("create_campaign", { ws, ...CAMPAIGN, source_ids: [source] } as never),
    "create the campaign",
  ) as string;
  await drain(service, ws);
  const generated = must(await service.from("campaigns").select("status, error_code").eq("id", campaign).single(), "read the campaign");
  if (generated.status !== "ready") throw new Error(`The campaign ended "${generated.status}" (${generated.error_code ?? "no reason"})`);

  // 6. Supply every missing detail, as a person would, and check the posts again.
  await supplyMissingDetails(owner, service, campaign);
  await drain(service, ws);
  const open = must(
    await service.from("flags").select("kind, field").eq("campaign_id", campaign).eq("status", "open"),
    "read the open flags",
  );
  if (open.length) throw new Error(`Flags still open after supplying the details: ${open.map((f) => `${f.kind} ${f.field}`).join(", ")}`);

  // 7. Review: one post waits for the reviewer; two are approved by them.
  const posts = must(
    await service.from("post_variants").select("id, channel, language").eq("campaign_id", campaign),
    "read the posts",
  );
  const post = (channel: Channel, language: string) => {
    const found = posts.find((row) => row.channel === channel && row.language === language);
    if (!found) throw new Error(`The campaign has no ${channel} post in ${language}`);
    return found.id;
  };
  const waiting = post("instagram", "en");
  const tomorrow = post("bluesky", "en");
  const nextWeek = post("facebook", "ko");
  for (const id of [waiting, tomorrow, nextWeek]) {
    check(await owner.client.rpc("transition_post", { post: id, to_status: "in_review" }), "submit a post for review");
  }
  for (const id of [tomorrow, nextWeek]) {
    must(await reviewer.client.rpc("transition_post", { post: id, to_status: "approved" }), "approve a post as the reviewer");
  }

  // 8. Mock accounts for Bluesky, Facebook and Instagram, connected by the owner.
  const accounts: Partial<Record<Channel, string>> = {};
  for (const provider of ["bluesky", "facebook", "instagram"] as const) {
    const account = mockAccount(provider, "Harbor Bakery");
    accounts[provider] = must(
      await owner.client.rpc("connect_social_account", {
        ws,
        account_provider: provider,
        account_external_id: account.externalId,
        account_display_name: account.displayName,
        account_handle: account.handle as string,
        access_enc: encrypt(account.tokens.accessToken),
        refresh_enc: null as unknown as string,
        access_expires: (account.tokens.expiresAt?.toISOString() ?? null) as string,
        refresh_expires: null as unknown as string,
        account_scopes: account.scopes,
        account_meta: account.meta as never,
      }),
      `connect the mock ${provider} account`,
    );
  }

  // 9. On the calendar: tomorrow 10:00 and a week from today 10:00, Seoul time.
  const schedule = async (id: string, provider: Channel, at: Date) =>
    must(
      await owner.client.rpc("schedule_post", { post: id, account: accounts[provider]!, publish_at: at.toISOString(), ai_label: false }),
      `schedule the ${provider} post`,
    );
  await schedule(tomorrow, "bluesky", seoulAt(1, 10));
  await schedule(nextWeek, "facebook", seoulAt(7, 10));

  // 9b. A finished experiment: one brief written as tips and as something fun. Each post
  // went out three to six weeks ago on the mock Instagram and Facebook accounts, the two
  // arms on alternate days at the same hours, so the readout has mature results to compare.
  const experiment = must(
    await owner.client.rpc("start_experiment", { ws, ...EXPERIMENT, source_ids: [source] } as never),
    "start the experiment",
  ) as string;
  await drain(service, ws);
  const arms = must(
    await service.from("experiment_arms").select("campaign_id, position").eq("experiment_id", experiment).order("position"),
    "read the experiment's arms",
  );
  // Settled as the main campaign's are: details supplied, nothing left open before they went out.
  for (const arm of arms) {
    await supplyMissingDetails(owner, service, arm.campaign_id!);
    await drain(service, ws);
    const left = must(
      await service.from("flags").select("kind, field").eq("campaign_id", arm.campaign_id!).eq("status", "open"),
      "read the experiment's open flags",
    );
    if (left.length) throw new Error(`Experiment flags still open: ${left.map((f) => `${f.kind} ${f.field}`).join(", ")}`);
  }
  const armPosts = must(
    await service
      .from("post_variants")
      .select("id, campaign_id, channel, language, caption")
      .in("campaign_id", arms.map((arm) => arm.campaign_id!))
      .order("channel")
      .order("language"),
    "read the experiment's posts",
  );
  for (const [armIndex, arm] of arms.entries()) {
    const own = armPosts.filter((row) => row.campaign_id === arm.campaign_id);
    if (own.length < 5) throw new Error(`An experiment arm has ${own.length} posts; its readout needs 5`);
    for (const [index, row] of own.entries()) {
      const provider = row.channel as "instagram" | "facebook";
      await publishedEarlier(service, ws, {
        post: row.id,
        account: accounts[provider]!,
        externalId: `mock-${provider}-experiment-${armIndex}-${String(index).padStart(2, "0")}`,
        caption: row.caption ?? "",
        at: seoulAt(-(22 + index * 3 + armIndex), [9, 13, 19][index % 3]!),
      });
    }
  }
  check(await owner.client.rpc("end_experiment", { experiment }), "end the experiment");

  // 10. Analytics: the mock Instagram and Facebook accounts' videos, imported with their views.
  // Queued as the six-hourly schedule does, so reseeding never spends the owner's "Sync now" allowance.
  for (const account of Object.values(accounts).filter((id): id is string => Boolean(id))) {
    check(
      await service.rpc("enqueue_job", { ws, job: "sync_account_media", job_payload: { account }, key: `sync_account_media:${account}` }),
      "queue the accounts' video imports",
    );
  }
  await drain(service, ws);
  // Then what the measured results suggest, as the nightly run would work it out.
  check(
    await service.rpc("enqueue_job", { ws, job: "compute_recommendations", job_payload: {}, key: `compute_recommendations:${ws}` }),
    "queue the recommendations",
  );
  await drain(service, ws);

  // 10b. A flyer that contradicts the menu (25% off, not 20%), read but not reviewed: the
  // checks open a conflict between the two sources for a person to settle on the Facts page.
  const flyer = await factSource(service, ws, {
    title: "Spring bread week flyer",
    url: "https://harbor-bakery.example.test/flyer",
    facts: FLYER_FACTS,
    status: "extracted",
  });
  await queueCheck(service, ws, flyer);
  await drain(service, ws);

  // 11. An approval rule, and people who sign in through the demo Google and Microsoft.
  must(
    await owner.client.rpc("save_approval_rule", {
      ws,
      rule: null as never,
      rule_name: "Prices and discounts need an owner",
      rule_enabled: true,
      conditions: { signals: ["price", "discount"] },
      roles: ["owner"],
    }),
    "save the approval rule",
  );
  const secret = process.env.AUTH_MOCK_SECRET;
  if (!secret) throw new Error("AUTH_MOCK_SECRET is not set. Run pnpm env:local.");
  for (const person of SSO_PEOPLE) {
    const user = await ensureUser(service, person.email, demoPassword(secret, person.email));
    check(
      await service.from("demo_identities").upsert({
        email: person.email,
        provider: person.provider,
        name: person.name,
        hosted_domain: person.domain,
        tenant: person.tenant,
        disabled: false,
      }),
      `add ${person.name} to the demo provider`,
    );
    await addMember(owner, ws, user, person.role);
  }

  // 12. Exactly one demo, in the state described in docs/demo.md.
  const workspaces = await ownedWorkspaces(service, [owner.id, reviewer.id]);
  expect(workspaces.filter((id) => !kept.includes(id))).toEqual([ws]);
  const [members, kit, sources, campaigns, all, flags, connected, scheduled, conflicts] = await Promise.all([
    service.from("workspace_members").select("user_id, role").eq("workspace_id", ws),
    service.from("brand_kits").select("fonts").eq("workspace_id", ws),
    service.from("sources").select("id").eq("workspace_id", ws),
    service.from("campaigns").select("status").eq("workspace_id", ws),
    service.from("post_variants").select("status").eq("workspace_id", ws),
    service.from("flags").select("id").eq("workspace_id", ws).eq("status", "open"),
    service.from("social_accounts").select("provider, status").eq("workspace_id", ws),
    service.from("scheduled_posts").select("status").eq("workspace_id", ws),
    service.from("fact_conflicts").select("attribute, status, facts!facts_conflict_fkey(value_text)").eq("workspace_id", ws),
  ]);
  expect(must(members, "count members").map((m) => m.role).sort()).toEqual(["editor", "owner", "owner", "reviewer", "reviewer"]);
  expect(must(kit, "read the brand kit")).toHaveLength(1);
  expect(must(sources, "count sources")).toHaveLength(2);
  expect(must(campaigns, "count campaigns")).toEqual([{ status: "ready" }, { status: "ready" }, { status: "ready" }]);
  const tally = <T extends { status: string }>(rows: T[]) =>
    rows.reduce<Record<string, number>>((count, row) => ({ ...count, [row.status]: (count[row.status] ?? 0) + 1 }), {});
  // Spring bread week: 4 languages x 4 channels; the experiment: 2 arms x 3 languages x 2 channels, all published.
  expect(tally(must(all, "count posts"))).toEqual({ draft: 13, in_review: 1, scheduled: 2, published: 12 });
  expect(must(flags, "count open flags")).toHaveLength(0);
  expect(must(connected, "count accounts").map((a) => a.provider).sort()).toEqual(["bluesky", "facebook", "instagram"]);
  const imported = must(
    await service.from("content_items").select("provider").eq("workspace_id", ws).eq("origin", "imported"),
    "count imported videos",
  );
  expect(imported.filter((item) => item.provider === "instagram")).toHaveLength(36);
  expect(imported.filter((item) => item.provider === "facebook")).toHaveLength(24);
  expect(tally(must(scheduled, "count scheduled posts"))).toEqual({ scheduled: 2, published: 12 });
  const measured = must(
    await service.from("content_items").select("latest_views").eq("workspace_id", ws).eq("origin", "app_post"),
    "count the experiment's measured posts",
  );
  expect(measured.filter((item) => item.latest_views !== null)).toHaveLength(12);
  expect(must(await service.from("experiments").select("status").eq("workspace_id", ws), "read the experiment")).toEqual([{ status: "complete" }]);
  const advice = must(await service.from("recommendations").select("id").eq("workspace_id", ws).eq("status", "active"), "count recommendations");
  expect(advice.length).toBeGreaterThan(0);
  const [conflict, ...others] = must(conflicts, "count fact conflicts");
  expect(others).toEqual([]);
  expect({ ...conflict, facts: conflict?.facts.map((fact) => fact.value_text).sort() }).toEqual({
    attribute: "discount",
    status: "open",
    facts: ["20% off", "25% off"],
  });

  const app = process.env.APP_URL ?? "http://localhost:3000";
  const at = (date: Date) => date.toLocaleString("en-GB", { timeZone: TIME_ZONE, dateStyle: "medium", timeStyle: "short" });
  console.log(
    [
      "",
      "Demo workspace ready: Harbor Bakery (demo)",
      "",
      "  !!! LOCAL DATABASE ONLY: these accounts share a password written in this file and in docs/demo.md. !!!",
      "",
      `  Sign in:   ${new URL(`/login?next=${encodeURIComponent(`/${ws}/dashboard`)}`, app).toString()}`,
      `  Owner:     ${OWNER_EMAIL}`,
      `  Reviewer:  ${REVIEWER_EMAIL}`,
      `  Password:  ${PASSWORD}`,
      "",
      "  Look at:",
      "  - Campaigns > Spring bread week: sixteen posts in English, Korean, Japanese and Spanish on four",
      "    channels; its Languages tab compares them side by side.",
      "  - As the reviewer: the Instagram post (English) waits for approval.",
      `  - Calendar: Bluesky (English) on ${at(seoulAt(1, 10))} and Facebook (Korean) on ${at(seoulAt(7, 10))}, Seoul time.`,
      "    Open each scheduled post and export its images before then, or it fails with \"images missing\".",
      "  - Analytics: 60 imported Instagram and Facebook videos with their views, by content type.",
      "  - Strategies: recommendations from those results, and the ended experiment \"Morning bread:",
      "    tips or fun?\" with its readout.",
      "  - Settings: brand kit, members, approval rules, and the mock Bluesky, Facebook and Instagram accounts.",
      "  - Facts: the flyer says 25% off where the menu says 20%; choose the value to use.",
      "  - Sign in as Hana (owner, Google demo) from the login page and set a sign-in policy under",
      "    Security. Then sign in as Mina (Google, demo) or Daniel (Microsoft, demo) and turn one of",
      "    them off at the demo provider.",
      "",
      "  Run pnpm seed:demo again to reset it; SEED_REMOVE=1 pnpm seed:demo removes it.",
      "",
    ].join("\n"),
  );
});

it.runIf(removing)("removes the demo workspace and accounts", async () => {
  const service = serviceClient();
  const users: { id: string; email: string }[] = [];
  for (const email of [OWNER_EMAIL, REVIEWER_EMAIL, ...SSO_PEOPLE.map((person) => person.email)]) {
    for (let page = 1; ; page++) {
      const { data, error } = await service.auth.admin.listUsers({ page, perPage: 200 });
      if (error) throw new Error(`Could not list users: ${error.message}`);
      const found = data.users.find((user) => user.email?.toLowerCase() === email);
      if (found) users.push({ id: found.id, email });
      if (found || data.users.length < 200) break;
    }
  }
  const owned = await ownedWorkspaces(service, users.map((user) => user.id));
  // Never take a real connected account down with the demo.
  const real = must(
    await service.from("social_accounts").select("display_name, provider").in("workspace_id", owned).neq("status", "disconnected").or("meta->>mock.is.null,meta->>mock.neq.true"),
    "look for real connected accounts",
  );
  if (real.length > 0) {
    throw new Error(
      `Not removing the demo: it holds a real connected account (${real.map((row) => `${row.provider} ${row.display_name ?? ""}`.trim()).join(", ")}). Disconnect it in Settings > Accounts first.`,
    );
  }
  await deleteWorkspaces(service, owned);
  for (const user of users) {
    const deleted = await service.auth.admin.deleteUser(user.id);
    if (deleted.error) throw new Error(`Could not delete ${user.email}: ${deleted.error.message}`);
  }
  check(await service.from("demo_identities").delete().in("email", SSO_PEOPLE.map((person) => person.email)), "remove the demo provider's accounts");
  console.log(users.length ? `Removed ${users.map((user) => user.email).join(", ")} and their workspaces.` : "No demo accounts to remove.");
});

/** A ready URL source with one chunk (and a mock embedding) holding the facts. */
async function factSource(
  service: ReturnType<typeof serviceClient>,
  ws: string,
  { title, url, facts, status }: { title: string; url: string; facts: FactSeed[]; status: "confirmed" | "extracted" },
) {
  const text = facts.map((fact) => `${fact.subject}: ${fact.value_text}`).join("\n");
  const source = must(
    await service
      .from("sources")
      .insert({ workspace_id: ws, kind: "url", role: "fact_source", url, title, status: "ready" })
      .select("id")
      .single(),
    "add the fact source",
  );
  const chunk = must(
    await service
      .from("source_chunks")
      .insert({
        workspace_id: ws,
        source_id: source.id,
        ordinal: 0,
        content: text,
        embedding: JSON.stringify(mockEmbedding(documentInput(title, text), EMBEDDING_DIMENSIONS)),
      })
      .select("id")
      .single(),
    "add the fact source's text",
  );
  check(
    await service.from("facts").insert(
      facts.map((fact) => ({ ...fact, workspace_id: ws, source_id: source.id, chunk_id: chunk.id, status, confidence: 1 })),
    ),
    "add the facts",
  );
  return source.id;
}

/** Queues the second reading of a source's facts, as reading a source does; drain() runs it. */
async function queueCheck(service: ReturnType<typeof serviceClient>, ws: string, source: string) {
  check(
    await service.rpc("enqueue_job", {
      ws,
      job: "crosscheck_facts",
      job_payload: { source, after: -1 },
      key: `crosscheck_facts:${source}:-1`,
    }),
    "queue the fact check",
  );
}

/** Fills every open missing detail through resolve_missing_fact, in each post's language. */
async function supplyMissingDetails(owner: TestUser, service: ReturnType<typeof serviceClient>, campaign: string) {
  const posts = must(await service.from("post_variants").select("id, language").eq("campaign_id", campaign), "read the posts");
  for (let round = 0; round < 10; round++) {
    const [flag] = must(
      await service.from("flags").select("id, field").eq("campaign_id", campaign).eq("kind", "missing_fact").eq("status", "open").limit(1),
      "read the missing details",
    );
    if (!flag) return;
    const value = SUPPLIED[flag.field];
    if (!value) throw new Error(`The demo has no value for the missing detail "${flag.field}"`);
    const texts = Object.fromEntries(posts.map((row) => [row.id, value.texts[row.language] ?? value.texts.en!]));
    check(
      await owner.client.rpc("resolve_missing_fact", {
        flag: flag.id,
        post_texts: texts,
        fact_value_text: value.texts.en!,
        fact_value_number: null as unknown as number,
        fact_currency: "",
        fact_value_date: (value.date ?? null) as string,
        save_fact: false,
      }),
      `supply the missing ${flag.field}`,
    );
  }
  throw new Error("Missing details kept coming back");
}
