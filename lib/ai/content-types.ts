import type { ContentType, Tone } from "@/lib/analytics/taxonomy";

/**
 * Everything the writers need to know about content types and tones: the
 * guidance added to the draft, transcreate and rewrite prompts, the
 * definitions the classifier prompt uses, and the opening lines the offline
 * writer uses (English and Korean; other languages fall back to its usual
 * opening). Kept here so the per-language writer and verifier files stay
 * free of it.
 */

/** One line per type: what the post should do. Used in prompts. */
export const CONTENT_TYPE_GUIDANCE: Record<ContentType, string> = {
  informative:
    "Informative: teach one useful thing (a tip, a how-to, a clear explanation). Lead with the takeaway; short numbered steps work well.",
  entertaining:
    "Entertaining: make it light and fun, with a relatable moment, gentle humour or a playful twist. Humour never changes, exaggerates or invents a fact: every price, discount, date and number stays exactly as the facts give it, and no joke is made at a customer's expense.",
  inspirational:
    "Inspirational: speak to what the reader hopes for and show how the offer helps them take a step towards it. Warm and encouraging, never preachy or exaggerated.",
  promotional:
    "Promotional: lead with the offer and the reason to act now. State the price, discount and dates exactly as the facts give them, and make the call to action clear.",
  announcement:
    "Announcement: say clearly what is new and when it starts. One piece of news per post.",
  behind_the_scenes:
    "Behind the scenes: show the people, the place or the process behind the business. Personal and specific, without inventing details the facts do not give.",
  social_proof:
    "Social proof: centre what customers say or achieve. Quote or paraphrase only reviews, ratings and results that are in the facts; never invent a testimonial.",
  interactive:
    "Interactive: invite a reply. Ask one clear question or offer a simple choice, and make it easy to answer in a comment.",
};

export const TONE_GUIDANCE: Record<Tone, string> = {
  playful: "Tone: playful. Light, upbeat, a little cheeky; emoji are fine where the channel suits them.",
  warm: "Tone: warm. Friendly and caring, like a neighbour recommending something.",
  professional: "Tone: professional. Clear, confident and polite; no slang or emoji.",
  bold: "Tone: bold. Short, punchy sentences and a confident call to action, without overstating any fact.",
};

/**
 * The prompt lines for a campaign's type and tone, or null when it has
 * neither. They are instructions from the app, so they never go inside the
 * untrusted data blocks.
 */
export function contentTypeGuidance(type: ContentType | null | undefined, tone: Tone | null | undefined): string | null {
  const lines: string[] = [];
  if (type) lines.push(`Content type requested. ${CONTENT_TYPE_GUIDANCE[type]}`);
  if (tone) lines.push(TONE_GUIDANCE[tone]);
  if (lines.length === 0) return null;
  lines.push("The content type and tone shape wording only. The facts, placeholders and limits above still apply in full.");
  return lines.join("\n");
}

/** What each type means, for the classifier prompt. */
export const CONTENT_TYPE_DEFINITIONS: Record<ContentType, string> = {
  informative: "teaches or explains: tips, how-tos, guides, facts about a topic",
  entertaining: "mainly meant to amuse: jokes, memes, relatable or funny moments",
  inspirational: "motivates or uplifts: aspirations, encouragement, stories of progress",
  promotional: "sells: prices, discounts, offers, deals, a push to buy or book now",
  announcement: "news: something new, opening, launching, changing or coming soon",
  behind_the_scenes: "shows the team, the workplace or how things are made",
  social_proof: "customer reviews, testimonials, ratings, results or numbers of happy customers",
  interactive: "asks the audience to respond: questions, polls, 'comment below', 'tag a friend'",
};

type Hooks = Record<ContentType, (name: string, formal: boolean) => string>;

const EN_HOOKS: Hooks = {
  informative: (name, formal) => (formal ? `Here is what to know about ${name}.` : `Quick guide: what to know about ${name}.`),
  entertaining: (name, formal) =>
    formal ? `A little smile for your day: ${name}.` : `POV: you just heard about ${name} and cannot stop smiling.`,
  inspirational: (name, formal) =>
    formal ? `Every goal starts with a first step. ${name} can help with yours.` : `Small steps lead somewhere. Take the next one with ${name}.`,
  promotional: (name, formal) => (formal ? `An offer worth a look: ${name}.` : `Good news for your wallet: ${name}.`),
  announcement: (name, formal) => (formal ? `We are pleased to announce ${name}.` : `Big news about ${name}.`),
  behind_the_scenes: (name, formal) =>
    formal ? `How we prepared ${name}, behind the scenes.` : `A look behind the scenes of ${name}.`,
  // Invites what customers say without claiming any: testimonials come only from facts.
  social_proof: (name, formal) =>
    formal ? `We would be glad to hear your thoughts on ${name}.` : `Your words about ${name} mean a lot to us.`,
  interactive: (name, formal) =>
    formal
      ? `We would love to hear from you: what would you like to know about ${name}?`
      : `Which part of ${name} are you most curious about? Tell us in the comments.`,
};

const KO_HOOKS: Hooks = {
  informative: (name, formal) => (formal ? `${name}, 꼭 알아 두실 내용을 정리했습니다.` : `${name}, 이것만 알면 돼요.`),
  entertaining: (name, formal) => (formal ? `오늘 하루 미소 한 스푼, ${name} 소식입니다.` : `${name} 소식 듣고 저도 모르게 웃음이 났어요.`),
  inspirational: (name, formal) =>
    formal ? `작은 한 걸음이 큰 변화를 만듭니다. ${name}, 함께 시작해 보시죠.` : `작은 한 걸음이 큰 변화를 만들어요. ${name}, 함께 시작해 봐요.`,
  promotional: (name, formal) => (formal ? `${name}, 놓치기 아까운 혜택을 안내해 드립니다.` : `${name}, 지금이 기회예요.`),
  announcement: (name, formal) => (formal ? `${name} 소식을 알려 드립니다.` : `드디어 공개합니다, ${name}.`),
  behind_the_scenes: (name, formal) => (formal ? `${name}, 준비 과정을 보여 드립니다.` : `${name}, 비하인드를 살짝 보여 드릴게요.`),
  social_proof: (name, formal) => (formal ? `${name}에 대한 여러분의 의견을 기다리겠습니다.` : `${name}에 대한 여러분의 한마디가 저희에게 큰 힘이 돼요.`),
  interactive: (name, formal) =>
    formal ? `${name}, 가장 궁금하신 점은 무엇인가요? 댓글로 알려 주세요.` : `${name}, 어떤 점이 제일 궁금해요? 댓글로 알려 주세요.`,
};

const HOOKS: Record<string, Hooks> = { en: EN_HOOKS, ko: KO_HOOKS };

/**
 * The offline writer's opening line for a type, in English or Korean; null
 * for other languages or when no type was asked for, so the writer keeps its
 * usual opening. `name` holds no numbers, so a hook never states a fact.
 */
export function contentTypeHook(
  type: ContentType | null | undefined,
  language: string,
  name: string,
  formal: boolean,
): string | null {
  if (!type) return null;
  const primary = language.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  const hooks = HOOKS[primary];
  return hooks ? hooks[type](name, formal) : null;
}
