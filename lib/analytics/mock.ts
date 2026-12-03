import { mulberry32, seedFrom } from "@/lib/analytics/random";
import type { ContentType } from "@/lib/analytics/taxonomy";
import { zonedParts, zonedToUtc } from "@/lib/calendar/time";
import type { ImportedMedia, MediaKind, MetricTarget, MetricValues } from "@/lib/channels/analytics";

/**
 * Realistic, deterministic demo videos and metrics for mock mode. Everything
 * comes from a mulberry32 stream seeded from the account id, so the same
 * account always gets the same 36 Instagram or 24 Facebook videos, spread over
 * the 180 days before it was connected. Metrics are a pure function of the
 * item and its age.
 *
 * Planted effects, for the analytics and recommendation engines to find:
 * - entertaining Reels in Korean, posted in the evening, get far more views;
 * - informative videos get more saves and longer watch time;
 * - promotional videos get fewer views.
 * The plan below gives each of those at least 11 items, enough for the
 * recommendation engine's floors (n >= 8 for "Do more") after the newest
 * ones are set aside as maturing.
 */

export { mulberry32, seedFrom };

export const MOCK_SPAN_DAYS = 180;
const DAY_MS = 86_400_000;

/** A standard normal draw (Box–Muller) from a uniform stream. */
function normal(random: () => number): number {
  const u = Math.max(random(), 1e-12);
  const v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

interface PlanRow {
  type: ContentType;
  language: "en" | "ko";
  count: number;
  /** How many of them are Reels; the rest are feed videos. */
  reels: number;
}

/** What each account posted. Totals: 36 on Instagram, 24 on Facebook. */
const PLAN: Record<"instagram" | "facebook", PlanRow[]> = {
  instagram: [
    { type: "entertaining", language: "ko", count: 9, reels: 9 },
    { type: "entertaining", language: "en", count: 3, reels: 3 },
    { type: "informative", language: "ko", count: 4, reels: 3 },
    { type: "informative", language: "en", count: 5, reels: 3 },
    { type: "promotional", language: "ko", count: 3, reels: 3 },
    { type: "promotional", language: "en", count: 4, reels: 4 },
    { type: "behind_the_scenes", language: "ko", count: 2, reels: 1 },
    { type: "behind_the_scenes", language: "en", count: 2, reels: 2 },
    { type: "inspirational", language: "en", count: 2, reels: 1 },
    { type: "social_proof", language: "ko", count: 1, reels: 1 },
    { type: "social_proof", language: "en", count: 1, reels: 0 },
  ],
  facebook: [
    { type: "entertaining", language: "ko", count: 3, reels: 3 },
    { type: "entertaining", language: "en", count: 3, reels: 2 },
    { type: "informative", language: "ko", count: 3, reels: 0 },
    { type: "informative", language: "en", count: 4, reels: 1 },
    { type: "promotional", language: "ko", count: 2, reels: 1 },
    { type: "promotional", language: "en", count: 3, reels: 1 },
    { type: "announcement", language: "en", count: 2, reels: 1 },
    { type: "announcement", language: "ko", count: 1, reels: 0 },
    { type: "interactive", language: "en", count: 2, reels: 0 },
    { type: "interactive", language: "ko", count: 1, reels: 0 },
  ],
};

export const MOCK_COUNTS = { instagram: 36, facebook: 24 } as const;

/** Captions per type and language. Mock data, labelled as such wherever it shows. */
const CAPTIONS: Record<"en" | "ko", Record<ContentType, string[]>> = {
  en: {
    entertaining: [
      "POV: you promised yourself just one croissant 😂",
      "Us when the oven timer goes off at 6am lol",
      "Plot twist: the latte art was a cat all along 😂",
      "That moment when the dough rises faster than you do lol",
    ],
    informative: [
      "3 tips for a better pour-over at home:\n1. Weigh your beans\n2. Use water just off the boil\n3. Let it bloom first",
      "How to store bread so it stays fresh: a quick guide",
      "Did you know? Here's how to tell when sourdough is ready to bake.",
    ],
    promotional: [
      "Weekend sale: 20% off all pastries. Shop now.",
      "Two coffees for $6 until Friday. Don't miss it.",
      "Use code BAKE10 for 10% off your first order.",
    ],
    behind_the_scenes: [
      "Behind the scenes at 5am: shaping today's loaves.",
      "Meet the team: our head baker in the kitchen.",
      "A sneak peek at how we make our croissants.",
    ],
    inspirational: [
      "Every great loaf starts with a first step. Keep going, dreamers.",
      "Believe in small steps. Progress is still progress.",
    ],
    social_proof: [
      "“Best croissant in the city” — a regular since day one ★★★★★",
      "Our customers say the cinnamon roll is worth the trip. Thank you for every review.",
    ],
    announcement: ["Big news: our second shop is now open.", "Introducing our new winter menu, available from Monday."],
    interactive: ["Croissant or pain au chocolat? Tell us in the comments.", "Which flavour should we bake next? Vote below."],
  },
  ko: {
    entertaining: [
      "다이어트는 내일부터... 오늘은 크루아상 ㅋㅋㅋ",
      "새벽 6시 오븐 알람 울릴 때 우리 표정 ㅋㅋ 현실 공감",
      "라떼아트 하다가 빵 터진 오늘의 웃긴 순간 😂",
      "반죽이 나보다 부지런한 현실 ㅎㅎ",
    ],
    informative: [
      "집에서 핸드드립 맛있게 내리는 방법:\n1. 원두 무게 재기\n2. 물 온도 맞추기\n3. 뜸 들이기",
      "빵을 오래 촉촉하게 보관하는 꿀팁을 정리했어요.",
      "알아 두면 좋은 사워도우 발효 확인 방법, 단계별로 알려 드려요.",
    ],
    promotional: ["주말 한정 전 품목 20% 할인! 놓치지 마세요.", "금요일까지 커피 두 잔 6,000원 특가예요.", "첫 주문 쿠폰 코드로 10% 할인 혜택 받으세요."],
    behind_the_scenes: ["새벽 5시, 오늘의 빵을 만드는 과정 비하인드.", "우리 팀 제빵사의 작업실 현장을 살짝 보여 드려요."],
    inspirational: ["작은 한 걸음이 큰 변화를 만들어요. 오늘도 도전을 응원해요."],
    social_proof: ["“인생 크루아상 찾았어요” - 단골 고객님 후기, 별점 4.9"],
    announcement: ["드디어 2호점 오픈 소식을 알려 드려요."],
    interactive: ["크루아상 vs 뺑오쇼콜라, 여러분의 선택은? 댓글로 알려 주세요."],
  },
};

/** The video list of one mock account. `connectedAt` anchors the dates, so they never shift. */
export function mockMedia(
  account: { id: string; provider: "instagram" | "facebook" },
  connectedAt: Date,
  timeZone: string,
): ImportedMedia[] {
  const random = mulberry32(seedFrom(`${account.provider}:${account.id}`));
  const slots: { row: PlanRow; reel: boolean }[] = [];
  for (const row of PLAN[account.provider]) {
    for (let i = 0; i < row.count; i++) slots.push({ row, reel: i < row.reels });
  }
  // A seeded shuffle, so types are spread over the months.
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [slots[i], slots[j]] = [slots[j]!, slots[i]!];
  }
  const gap = MOCK_SPAN_DAYS / slots.length;
  const tag = seedFrom(account.id).toString(16).padStart(8, "0");
  return slots.map(({ row, reel }, index) => {
    // Oldest first; the newest is a day or two before the account was connected.
    const daysBefore = MOCK_SPAN_DAYS - index * gap - random() * (gap * 0.6) - 1;
    const day = new Date(connectedAt.getTime() - daysBefore * DAY_MS);
    const evening = row.type === "entertaining" && row.language === "ko" ? random() < 0.85 : random() < 0.25;
    const hour = evening ? 18 + Math.floor(random() * 4) : 8 + Math.floor(random() * 9);
    const minute = Math.floor(random() * 60);
    const { year, month, day: date } = zonedParts(day, timeZone);
    const publishedAt = zonedToUtc({ year, month, day: date, hour, minute, second: 0 }, timeZone);
    const templates = CAPTIONS[row.language][row.type];
    const caption = templates[Math.floor(random() * templates.length)]!;
    const durationSec = reel ? 8 + Math.round(random() * 37) : 30 + Math.round(random() * 150);
    const externalId = `mock-${account.provider}-${tag}-${String(index).padStart(2, "0")}`;
    const kind: MediaKind = reel ? "reel" : "video";
    return {
      externalId,
      mediaKind: kind,
      caption,
      permalink: `https://example.test/${account.provider}/media/${externalId}`,
      publishedAt,
      durationSec,
      contentType: row.type,
      language: row.language,
    };
  });
}

/** Typical views of an item a day of type and kind would get, relative to the account. */
const TYPE_VIEWS: Record<ContentType, number> = {
  entertaining: 1.25,
  informative: 1,
  inspirational: 0.95,
  promotional: 0.45,
  announcement: 0.9,
  behind_the_scenes: 0.9,
  social_proof: 0.85,
  interactive: 1,
};
const KIND_VIEWS: Record<MediaKind, number> = { reel: 1.2, video: 0.8, image: 0.6, carousel: 0.75, text: 0 };
const SCALE: Record<string, number> = { instagram: 2400, facebook: 1200, bluesky: 0, linkedin: 0 };
const LIKE_RATE: Record<ContentType, number> = {
  entertaining: 0.055,
  informative: 0.05,
  inspirational: 0.05,
  promotional: 0.02,
  announcement: 0.035,
  behind_the_scenes: 0.05,
  social_proof: 0.04,
  interactive: 0.045,
};
/** Share of the video an average viewer watches. */
const WATCHED: Record<ContentType, number> = {
  entertaining: 0.42,
  informative: 0.62,
  inspirational: 0.45,
  promotional: 0.22,
  announcement: 0.35,
  behind_the_scenes: 0.48,
  social_proof: 0.38,
  interactive: 0.36,
};

/**
 * Metrics of one item at `now`. Views climb towards a plateau over the first
 * few days (as real posts do), so items two weeks old have settled.
 */
export function mockMetrics(provider: string, target: MetricTarget, timeZone: string, now: Date): MetricValues | null {
  const ageDays = (now.getTime() - target.publishedAt.getTime()) / DAY_MS;
  // Platforms report nothing for the first hours.
  if (ageDays < 2 / 24) return null;
  const random = mulberry32(seedFrom(`metrics:${target.externalId}`));
  const type = target.contentType ?? "informative";
  const hour = zonedParts(target.publishedAt, timeZone).hour;
  const evening = hour >= 18 && hour < 22;
  let factor = TYPE_VIEWS[type] * KIND_VIEWS[target.mediaKind];
  if (type === "entertaining" && target.language === "ko") factor *= evening ? 2.6 : 1.5;
  const noise = Math.exp(0.32 * normal(random));
  const growth = 1 - Math.exp(-ageDays / 2.5);
  const reachShare = 0.68 + random() * 0.1;
  const likeNoise = 0.85 + random() * 0.3;

  if (provider === "bluesky") {
    // No view counts: only engagements, from a small audience.
    const audience = 60 * TYPE_VIEWS[type] * noise * growth;
    const likes = Math.round(audience * 0.3 * likeNoise);
    const comments = Math.round(audience * (type === "interactive" ? 0.12 : 0.04));
    const shares = Math.round(audience * 0.06);
    return { views: null, reach: null, likes, comments, shares, saves: null, watchTimeSec: null, avgWatchSec: null, raw: { mock: true } };
  }
  if (provider === "linkedin") return null;

  const views = Math.round((SCALE[provider] ?? 1000) * factor * noise * growth);
  const reach = Math.round(views * reachShare);
  const likes = Math.round(views * LIKE_RATE[type] * likeNoise);
  const comments = Math.round(views * (type === "interactive" ? 0.016 : 0.004) * likeNoise);
  const shares = Math.round(views * (type === "entertaining" ? 0.013 : type === "informative" ? 0.008 : 0.004));
  const saves = Math.round(views * (type === "informative" ? 0.05 : 0.006));
  const video = target.mediaKind === "reel" || target.mediaKind === "video";
  const avgWatchSec = video && target.durationSec ? Math.round(target.durationSec * WATCHED[type] * (0.9 + random() * 0.2) * 10) / 10 : null;
  const watchTimeSec = avgWatchSec !== null ? Math.round(views * avgWatchSec) : null;
  return { views, reach, likes, comments, shares, saves, watchTimeSec, avgWatchSec, raw: { mock: true } };
}
