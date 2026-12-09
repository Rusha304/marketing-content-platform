import { nativeLanguage } from "@/lib/ai/mock-words";
import { CONTENT_TYPES, isContentType, type ContentType, type Tone } from "@/lib/analytics/taxonomy";

/**
 * Everything the writers need to know about content types and tones: each
 * type's recipe (its purpose, the shapes a post of it can take, how it opens,
 * its tone, its call to action, the words on its graphic and a nudge for the
 * design), the guidance built from them for the draft, transcreate, rewrite
 * and polish prompts, the definitions the classifier prompt uses, and the
 * opening lines the offline writer uses (several shapes in English and
 * Korean, one in the other content languages). Kept here so the per-language
 * writer and verifier files stay free of it.
 *
 * A recipe is a range, not a template: the writer gives each post of a
 * campaign its own shape, fits it to the channel and may borrow a touch of
 * another type, so posts of one type still read differently.
 */

export interface ContentRecipe {
  /** What a post of this type is for. */
  purpose: string;
  /** Structures a post of this type can take; the writer picks one per post. */
  shapes: string[];
  /** How the first line reads. */
  opening: string;
  tone: string;
  /** The kind of call to action. */
  cta: string;
  /** How the words on the graphic read. */
  graphic: string;
  /** What to do when the facts lack what the type needs, so nothing is invented. */
  fallback: string;
  /** What the layout might lean towards. A nudge for the art director, not a rule. */
  design: string;
}

export const CONTENT_TYPE_RECIPES: Record<ContentType, ContentRecipe> = {
  informative: {
    purpose: "teach one useful thing about the offer, so the post is worth saving.",
    shapes: [
      "a quick tip: one practical tip and why it helps",
      "a short how-to: two to four steps on their own short lines (dashes or line breaks, no numbering)",
      "a question answered: a question readers ask, answered plainly",
      "a mix-up cleared up: a common confusion and the clear answer, from the facts",
    ],
    opening: "the takeaway, or the question the post answers; never a sales pitch",
    tone: "clear, helpful and specific, like a knowledgeable friend rather than a brochure",
    cta: "a learn-more or save-this action (\"See the guide\", \"Save for later\")",
    graphic: "the headline names the tip or the question; the subline gives the key point",
    fallback: "teach only what the facts support; with little to teach, explain what the offer is and who it suits",
    design: "a clear, structured layout with room for the words, list-like or editorial",
  },
  entertaining: {
    purpose: "make the reader smile and link the brand with a good feeling.",
    shapes: [
      "a relatable moment (\"that feeling when ...\")",
      "a playful exaggeration of a feeling, never of a fact",
      "a mini scene or a point-of-view line",
      "a just-for-fun this-or-that",
    ],
    opening: "a playful line that sets up the moment or the joke",
    tone:
      "light, witty and warm. Humour never changes, exaggerates or invents a fact: every price, discount, date and number stays exactly as the facts give it, and no joke is made at a customer's expense",
    cta: "light and friendly (\"Come see\", \"Grab yours\")",
    graphic: "a short punchline as the headline; the subline lands the point or the offer",
    fallback: "when a joke would need a detail the facts do not give, joke about the feeling instead",
    design: "playful: a tilted snapshot, stickers, a marker headline, a burst of colour",
  },
  inspirational: {
    purpose: "speak to what the reader hopes for and show how the offer helps them take a step towards it.",
    shapes: [
      "the hope and the first step",
      "a before-and-after feeling (never an invented result)",
      "a short, encouraging note to the reader",
      "a small story of progress, told only as the facts tell it",
    ],
    opening: "a line about the reader's hope or goal, in their own words",
    tone: "warm and encouraging, never preachy or exaggerated; no promise the facts do not make",
    cta: "an inviting first step (\"Start today\", \"Take the first step\")",
    graphic: "the encouraging line as the headline; the subline ties it to the offer",
    fallback: "with no story in the facts, speak to the reader's hope directly rather than inventing one",
    design: "airy and calm: generous space, quiet or elegant type, a photo with feeling",
  },
  promotional: {
    purpose: "sell: lead with the offer and give a reason to act now.",
    shapes: [
      "offer first: the deal, then what the reader gets",
      "the problem and the offer that solves it",
      "the value: what the reader gets for the price",
      "a reason to act now from the facts (an end date, limited places), never an invented deadline or scarcity",
    ],
    opening: "the offer itself: the price, discount or what is included, exactly as the facts give it",
    tone: "confident and direct; prices, discounts and dates exactly as the facts give them",
    cta: "a clear buying action (\"Book now\", \"Shop the offer\")",
    graphic: "the offer carries the headline or the badge; the subline gives the reason to act",
    fallback: "with no price or offer in the facts, lead with the strongest benefit and invent no deal",
    design: "the offer as the hero: bold type and a strong focal point",
  },
  announcement: {
    purpose: "share news: what is new and when it starts. One piece of news per post.",
    shapes: [
      "the news first: what is new, then when and where",
      "save the date: the date first, then what it is",
      "what is changing and what it means for the reader",
      "a teaser of what is coming, then when",
    ],
    opening: "the news itself, with the date or start up front when the facts give one",
    tone: "clear and upbeat, like good news told plainly",
    cta: "a next step for the news (\"Save the date\", \"Find out more\")",
    graphic: "the news as the headline; the date, when there is one, prominent in the subline",
    fallback:
      "with no date in the facts, say what is new and leave the timing out (or write its placeholder when it is a required detail)",
    design: "an announcement: the news and its date set large, in bold or spaced-capital type",
  },
  behind_the_scenes: {
    purpose: "show the people, the place or the process behind the business, so readers feel they know it.",
    shapes: [
      "meet the maker: who is behind it and what they care about",
      "the process: how it is made or prepared",
      "the place: a look inside",
      "before the doors open: the preparation readers never see",
    ],
    opening: "an insider's line that invites the reader in (\"Here is how ...\", \"Meet ...\")",
    tone: "personal, candid and specific, without inventing names, details or stories the facts do not give",
    cta: "a soft invitation (\"Come say hello\", \"See how it's made\")",
    graphic: "the headline invites the reader in; the subline names the person, place or step",
    fallback:
      "when the facts name no person or process, show what they do describe (the product, the place) rather than inventing one",
    design: "candid and authentic: a snapshot or polaroid-style photo, a warm editorial feel",
  },
  social_proof: {
    purpose: "show that others value the business, so the reader trusts it.",
    shapes: [
      "a short quote: one review or rating from the facts, quoted exactly",
      "a mini story: a customer's situation and result, only as the facts tell it",
      "the numbers: a rating or a count of customers exactly as the facts give it",
      "why people choose it: the reasons the facts give",
    ],
    opening: "the quote, the result or the number itself",
    tone:
      "grounded and genuine. Quote or paraphrase only reviews, ratings and results that are in the facts; never invent a testimonial, a name or a number",
    cta: "a trust-led action (\"See why\", \"Try it yourself\")",
    graphic: "the quote or the result as the headline, in quotation marks when it is a quote",
    fallback:
      "with no review, rating or result in the facts, invent none: make the case with proof the facts do give (a guarantee, what is included) or invite readers to share their experience",
    design: "words first: when the post quotes a customer or states a result from the facts, large quotation marks with that quote or result as the hero; otherwise a warm, words-led layout without quotation marks",
  },
  interactive: {
    purpose: "start a conversation: invite a reply that is easy to give.",
    shapes: [
      "a direct question to the reader",
      "a this-or-that choice",
      "fill in the blank (\"My perfect Saturday starts with ___\")",
      "pick a favourite from options the facts give",
    ],
    opening: "the question or the choice itself, in the first line",
    tone: "friendly, curious and easy to answer; one question per post",
    cta: "an invitation to reply (\"Tell us below\", \"Vote in the comments\")",
    graphic: "the question or the choice as the headline; the subline gives the options or the offer",
    fallback: "ask about the reader's own taste or plans rather than about details the facts do not give",
    design: "words first: the question as the hero in big type, with playful accents",
  },
};

const typeName = (type: ContentType) => type.replace(/_/g, " ");

/** The full recipe for a type, as prompt text. */
function recipeText(type: ContentType): string {
  const recipe = CONTENT_TYPE_RECIPES[type];
  const name = typeName(type);
  return [
    `${name.charAt(0).toUpperCase()}${name.slice(1)}: ${recipe.purpose}`,
    `- Shapes to choose from: ${recipe.shapes.join("; ")}.`,
    `- Opening line: ${recipe.opening}.`,
    `- Tone: ${recipe.tone}.`,
    `- Call to action: ${recipe.cta}.`,
    `- Words on the graphic: ${recipe.graphic}.`,
    `- When the facts lack what it needs: ${recipe.fallback}.`,
  ].join("\n");
}

/** Each type's recipe as prompt text. */
export const CONTENT_TYPE_GUIDANCE = Object.fromEntries(CONTENT_TYPES.map((type) => [type, recipeText(type)])) as Record<
  ContentType,
  string
>;

export const TONE_GUIDANCE: Record<Tone, string> = {
  playful: "Tone: playful. Light, upbeat, a little cheeky; emoji are fine where the channel suits them.",
  warm: "Tone: warm. Friendly and caring, yet the first sentence still says what matters; never a greeting on its own (\"Hey friends!\").",
  professional: "Tone: professional. Clear, confident and polite; no slang or emoji.",
  bold: "Tone: bold. Short, punchy sentences and a confident call to action, without overstating any fact.",
};

/** How a shape is fitted to each channel. */
const CHANNEL_FIT =
  "Fit the shape to the channel: on LinkedIn a considered, professional post; on Instagram visual-first, where a carousel suits a list, steps or a story; on Facebook conversational; on Bluesky one tight idea.";

/** Asked of a whole campaign (draft and transcreate): a recipe, not a template. */
export const CAMPAIGN_VARIETY = [
  "Use the recipe as a range, not a template. Give each post its own shape from the list (or another that fits the type), so no two posts of the campaign open or run the same way.",
  CHANNEL_FIT,
  "A post may borrow a touch of another type when it suits it (a promotional post that ends with a question, an announcement with a glimpse behind the scenes), but the requested type leads.",
  "In each post's concept, give type (the requested type) and shape (a few words naming the shape you chose).",
].join("\n");

/** Every type in brief, for a campaign where the writer chooses. */
function typeMenu(): string {
  return CONTENT_TYPES.map((type) => {
    const recipe = CONTENT_TYPE_RECIPES[type];
    return `- ${type}: ${recipe.purpose} Shapes: ${recipe.shapes.join("; ")}. Opening: ${recipe.opening}. Tone: ${recipe.tone}.`;
  }).join("\n");
}

export const WRITER_CHOOSES =
  "No content type was requested: for each post choose the type that suits it and its channel best, from these recipes. The posts of a campaign may take different types; give each its own shape. Let the campaign's objective guide the mix: a promotion with an offer or price in the facts has at least one post that leads with it; a launch or event has at least one that leads with what is new and when.";

const FACTS_STILL_APPLY =
  "The content type shapes the structure, the opening line, the tone, the call to action and the words on the graphic. The facts, placeholders and limits above still apply in full: never invent a review, a deadline, a number or any other detail to fit a shape.";

/**
 * The prompt lines for a campaign's type and tone. They are instructions from
 * the app, so they never go inside the untrusted data blocks.
 * - scope "campaign" (draft, transcreate): the requested type's recipe, each
 *   post taking its own shape; with no type, the writer chooses a type per
 *   post from all the recipes and labels it in the post's concept.
 * - scope "post" (rewrite, polish): the post keeps its type and shape unless
 *   the instruction asks for another.
 */
export function contentTypeGuidance(
  type: ContentType | null | undefined,
  tone: Tone | null | undefined,
  scope: "campaign" | "post" = "campaign",
): string {
  const lines: string[] = [];
  if (type) {
    lines.push(`Content type requested. ${CONTENT_TYPE_GUIDANCE[type]}`);
    lines.push(
      scope === "campaign"
        ? CAMPAIGN_VARIETY
        : `Keep the post's type and the shape its concept names unless the instruction asks for another.\n${CHANNEL_FIT}`,
    );
  } else if (scope === "campaign") {
    lines.push(
      [
        WRITER_CHOOSES,
        typeMenu(),
        CHANNEL_FIT,
        "In each post's concept, give type (the type you chose) and shape (a few words naming the shape).",
      ].join("\n"),
    );
  } else {
    lines.push("Keep the post's content type and shape (named in its concept) unless the instruction asks for another.");
  }
  if (tone) lines.push(TONE_GUIDANCE[tone]);
  lines.push(FACTS_STILL_APPLY);
  return lines.join("\n");
}

/**
 * The art director's nudge for a post's type, or null for no type. The type
 * may come from a stored concept, which is not parsed again, so it is checked
 * here. An offer is made the hero only when the post has one to show.
 */
export function contentTypeDesignNudge(type: unknown, hasOffer: boolean): string | null {
  if (!isContentType(type)) return null;
  const offerless = type === "promotional" && !hasOffer;
  const design = offerless ? "the strongest benefit as the hero, in bold type with a strong focal point" : CONTENT_TYPE_RECIPES[type].design;
  const badge = hasOffer && type === "promotional" ? " Give the offer its badge." : "";
  const name = typeName(type);
  return `This is ${/^[aeiou]/.test(name) ? "an" : "a"} ${name} post, which a layout like this tends to suit: ${design}.${badge} This is a nudge, not a rule: the post's idea, the variety asked for and any changes a reviewer asked for come first.`;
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

type Hook = (name: string, formal: boolean) => string;
/** Each type's openings, one per shape (see MOCK_SHAPES); a language may have only the first. */
type Hooks = Record<ContentType, Hook[]>;

/**
 * The shapes the offline writer's openings take, in the order of the English
 * and Korean openings. A post takes the shape at its place in the campaign.
 */
export const MOCK_SHAPES: Record<ContentType, string[]> = {
  informative: ["a quick tip", "a short how-to", "a question answered"],
  entertaining: ["a point-of-view line", "a playful warning", "a light twist"],
  inspirational: ["the hope and the first step", "picture where you want to be", "an encouraging note"],
  promotional: ["offer first", "a reason to choose it now", "the value at a glance"],
  announcement: ["the news first", "save the date", "a teaser of what is coming"],
  behind_the_scenes: ["a look behind the scenes", "meet the people", "the process"],
  social_proof: ["your words matter", "an invitation to review", "experiences that help others"],
  interactive: ["a direct question", "a this-or-that choice", "fill in the blank"],
};

const EN_HOOKS: Hooks = {
  informative: [
    (name, formal) => (formal ? `Here is what to know about ${name}.` : `Quick guide: what to know about ${name}.`),
    (name, formal) => (formal ? `How to make the most of ${name}, step by step.` : `How to get the most out of ${name}, step by step:`),
    (name, formal) => (formal ? `How does ${name} work? Here is a clear answer.` : `Wondering how ${name} works? Here is the short answer.`),
  ],
  entertaining: [
    (name, formal) => (formal ? `A little smile for your day: ${name}.` : `POV: you just heard about ${name} and cannot stop smiling.`),
    (name, formal) => (formal ? `Fair warning: ${name} may cause spontaneous smiling.` : `Warning: ${name} may cause sudden happy dancing.`),
    (name, formal) => (formal ? `A small twist in an ordinary day: ${name}.` : `Plot twist: the best part of the week is ${name}.`),
  ],
  inspirational: [
    (name, formal) =>
      formal ? `Every goal starts with a first step. ${name} can help with yours.` : `Small steps lead somewhere. Take the next one with ${name}.`,
    (name, formal) =>
      formal ? `Picture where you would like to be. ${name} can be part of the journey.` : `Picture where you want to be. ${name} is a step on the way.`,
    (name, formal) => (formal ? `Your goals deserve support, and ${name} is here to help.` : `You have got this, and ${name} is here to help.`),
  ],
  promotional: [
    (name, formal) => (formal ? `An offer worth a look: ${name}.` : `Good news for your wallet: ${name}.`),
    (name, formal) => (formal ? `A good reason to choose ${name} today.` : `Your sign to treat yourself: ${name}.`),
    (name, formal) => (formal ? `What ${name} includes, at a glance.` : `Here is what you get with ${name}.`),
  ],
  announcement: [
    (name, formal) => (formal ? `We are pleased to announce ${name}.` : `Big news about ${name}.`),
    (name, formal) => (formal ? `Mark your calendar: ${name}.` : `Save the date: ${name}.`),
    (name, formal) => (formal ? `Introducing ${name}.` : `Something new is coming: ${name}.`),
  ],
  behind_the_scenes: [
    (name, formal) => (formal ? `How we prepared ${name}, behind the scenes.` : `A look behind the scenes of ${name}.`),
    (name, formal) => (formal ? `Meet the people behind ${name}.` : `Meet the team behind ${name}.`),
    (name, formal) => (formal ? `From the first idea to ${name}: our process.` : `From idea to ${name}: how it comes together.`),
  ],
  // Invites what customers say without claiming any: testimonials come only from facts.
  social_proof: [
    (name, formal) => (formal ? `We would be glad to hear your thoughts on ${name}.` : `Your words about ${name} mean a lot to us.`),
    (name, formal) => (formal ? `Have you tried ${name}? We would welcome your review.` : `Tried ${name}? Tell us how it went.`),
    (name, formal) =>
      formal ? `Your experience with ${name} helps others decide.` : `What you say about ${name} helps others choose.`,
  ],
  interactive: [
    (name, formal) =>
      formal
        ? `We would love to hear from you: what would you like to know about ${name}?`
        : `Which part of ${name} are you most curious about? Tell us in the comments.`,
    (name, formal) =>
      formal
        ? `Weekday or weekend: when would you enjoy ${name} most? Tell us below.`
        : `This or that: ${name} on a weekday or at the weekend? Tell us below.`,
    (name, formal) =>
      formal ? `Complete the sentence: ${name} would be perfect for ___.` : `Fill in the blank: my favourite thing about ${name} is ___.`,
  ],
};

const KO_HOOKS: Hooks = {
  informative: [
    (name, formal) => (formal ? `${name}, 꼭 알아 두실 내용을 정리했습니다.` : `${name}, 이것만 알면 돼요.`),
    (name, formal) => (formal ? `${name}, 단계별로 활용하는 방법을 알려 드립니다.` : `${name}, 이렇게 쓰면 더 좋아요.`),
    (name, formal) =>
      formal ? `${name}, 어떻게 이용하면 좋을까요? 간단히 알려 드립니다.` : `${name}, 어떻게 쓰는지 궁금하셨죠? 짧게 정리했어요.`,
  ],
  entertaining: [
    (name, formal) => (formal ? `오늘 하루 미소 한 스푼, ${name} 소식입니다.` : `${name} 소식 듣고 저도 모르게 웃음이 났어요.`),
    (name, formal) => (formal ? `주의: ${name} 소식에 저절로 미소가 지어질 수 있습니다.` : `주의: ${name} 보면 자꾸 웃음이 나요.`),
    (name, formal) => (formal ? `평범한 하루에 작은 반전, ${name}.` : `반전 주의! 이번 주 하이라이트는 ${name}.`),
  ],
  inspirational: [
    (name, formal) =>
      formal ? `작은 한 걸음이 큰 변화를 만듭니다. ${name}, 함께 시작해 보시죠.` : `작은 한 걸음이 큰 변화를 만들어요. ${name}, 함께 시작해 봐요.`,
    (name, formal) =>
      formal ? `꿈꾸는 모습을 떠올려 보세요. ${name}, 그 길에 함께합니다.` : `원하는 모습을 그려 보세요. ${name}, 그 여정에 함께할게요.`,
    (name, formal) => (formal ? `당신의 목표를 응원합니다. ${name}, 힘이 되어 드리겠습니다.` : `할 수 있어요. ${name}, 옆에서 응원할게요.`),
  ],
  promotional: [
    (name, formal) => (formal ? `${name}, 놓치기 아까운 혜택을 안내해 드립니다.` : `${name}, 지금이 기회예요.`),
    (name, formal) => (formal ? `오늘 ${name}, 선택할 이유가 충분합니다.` : `나를 위한 선물, ${name}.`),
    (name, formal) => (formal ? `${name}, 무엇이 포함되는지 한눈에 보세요.` : `${name}, 이런 혜택이 들어 있어요.`),
  ],
  announcement: [
    (name, formal) => (formal ? `${name} 소식을 알려 드립니다.` : `드디어 공개합니다, ${name}.`),
    (name, formal) => (formal ? `일정을 확인해 주세요: ${name}.` : `달력에 표시해 두세요: ${name}.`),
    (name, formal) => (formal ? `새로운 소식을 전합니다, ${name}.` : `새로운 게 온다! ${name}.`),
  ],
  behind_the_scenes: [
    (name, formal) => (formal ? `${name}, 준비 과정을 보여 드립니다.` : `${name}, 비하인드를 살짝 보여 드릴게요.`),
    (name, formal) => (formal ? `${name}, 만드는 사람들을 소개합니다.` : `${name} 뒤에 있는 사람들을 만나 보세요.`),
    (name, formal) => (formal ? `아이디어에서 ${name}까지, 준비 과정을 공개합니다.` : `아이디어에서 ${name}까지, 그 과정을 보여 드릴게요.`),
  ],
  social_proof: [
    (name, formal) => (formal ? `${name}에 대한 여러분의 의견을 기다리겠습니다.` : `${name}에 대한 여러분의 한마디가 저희에게 큰 힘이 돼요.`),
    (name, formal) => (formal ? `${name}, 이용해 보셨나요? 후기를 남겨 주세요.` : `${name} 써 보셨어요? 어땠는지 알려 주세요.`),
    (name, formal) =>
      formal ? `여러분의 경험이 다른 분들의 선택에 도움이 됩니다. ${name} 후기를 기다립니다.` : `${name}, 여러분의 솔직한 이야기가 가장 소중해요.`,
  ],
  interactive: [
    (name, formal) =>
      formal ? `${name}, 가장 궁금하신 점은 무엇인가요? 댓글로 알려 주세요.` : `${name}, 어떤 점이 제일 궁금해요? 댓글로 알려 주세요.`,
    (name, formal) =>
      formal ? `${name}, 평일과 주말 중 언제가 더 좋으세요? 댓글로 알려 주세요.` : `${name}, 평일파예요 주말파예요? 댓글로 골라 주세요.`,
    (name, formal) => (formal ? `빈칸을 채워 주세요: ${name}, ___에 딱 맞습니다.` : `빈칸 채우기: ${name}, 나에게는 ___!`),
  ],
};

// Formal is usted; otherwise tú, as Spanish social posts usually are.
const ES_HOOKS: Hooks = {
  informative: [
    (name, formal) =>
      formal ? `Le contamos lo que conviene saber sobre ${name}.` : `Guía rápida: lo que debes saber sobre ${name}.`,
  ],
  entertaining: [
    (name, formal) =>
      formal ? `Algo para sonreír hoy: ${name}.` : `POV: te acabas de enterar de ${name} y no puedes dejar de sonreír.`,
  ],
  inspirational: [
    (name, formal) =>
      formal
        ? `Las grandes metas empiezan con pasos pequeños. ${name} le acompaña en el camino.`
        : `Paso a paso se llega lejos. Da el siguiente con ${name}.`,
  ],
  promotional: [(name, formal) => (formal ? `Ofertas que merecen su atención: ${name}.` : `Buenas noticias para tu bolsillo: ${name}.`)],
  announcement: [(name, formal) => (formal ? `Nos complace anunciar ${name}.` : `Grandes noticias sobre ${name}.`)],
  behind_the_scenes: [
    (name, formal) =>
      formal ? `Así preparamos ${name}, detrás de cámaras.` : `Te mostramos lo que pasa detrás de cámaras en ${name}.`,
  ],
  social_proof: [
    (name, formal) =>
      formal ? `Nos encantaría conocer su opinión sobre ${name}.` : `Tus palabras sobre ${name} significan mucho para nosotros.`,
  ],
  interactive: [
    (name, formal) =>
      formal
        ? `Nos encantaría saber de usted: ¿qué le gustaría saber sobre ${name}?`
        : `¿Qué es lo que más te intriga de ${name}? Cuéntanos en los comentarios.`,
  ],
};

// Formal is keigo (ご案内いたします); otherwise です/ます, never plain form. No 一 in
// 一歩 or 一番: the claim check reads Han numerals.
const JA_HOOKS: Hooks = {
  informative: [
    (name, formal) =>
      formal ? `${name}について、知っておきたいポイントをまとめました。` : `${name}、これだけ知っておけば大丈夫です。`,
  ],
  entertaining: [
    (name, formal) =>
      formal ? `今日をちょっと楽しく。${name}のお知らせです。` : `${name}の話を聞いて、思わず笑顔になりました。`,
  ],
  inspirational: [
    (name, formal) =>
      formal
        ? `小さな歩みが、大きな変化につながります。${name}とともに始めてみませんか。`
        : `少しずつでも前へ。${name}と次の歩みを踏み出しましょう。`,
  ],
  promotional: [(name, formal) => (formal ? `${name}、見逃せない特典をご案内いたします。` : `${name}、今がチャンスです。`)],
  announcement: [(name, formal) => (formal ? `${name}についてお知らせいたします。` : `ついに発表です、${name}。`)],
  behind_the_scenes: [
    (name, formal) =>
      formal ? `${name}の準備の様子をご紹介いたします。` : `${name}の舞台裏をちょっとだけお見せします。`,
  ],
  social_proof: [
    (name, formal) =>
      formal ? `${name}へのご意見・ご感想をお待ちしております。` : `${name}についての皆さんの声が、私たちの励みになっています。`,
  ],
  interactive: [
    (name, formal) =>
      formal
        ? `${name}について、特に気になる点は何でしょうか。コメントでお聞かせください。`
        : `${name}、どこが特に気になりますか？コメントで教えてください。`,
  ],
};

// Formal is 您; otherwise 你. No 一 (一起, 一点): the claim check reads Han numerals.
const ZH_HOOKS: Hooks = {
  informative: [(name, formal) => (formal ? `关于${name}，您需要了解的要点都在这里。` : `${name}，看这篇就够了。`)],
  entertaining: [(name, formal) => (formal ? `给今天添点乐趣：${name}。` : `听到${name}的消息，忍不住笑出声来。`)],
  inspirational: [
    (name, formal) => (formal ? `每段旅程都始于脚下。${name}与您同行。` : `积跬步，至千里。带上${name}，继续向前。`),
  ],
  promotional: [(name, formal) => (formal ? `${name}，诚意优惠，敬请留意。` : `${name}，钱包的好消息来了！`)],
  announcement: [(name, formal) => (formal ? `我们很高兴宣布：${name}。` : `重磅消息：${name}！`)],
  behind_the_scenes: [(name, formal) => (formal ? `带您走进${name}的幕后准备。` : `带你看看${name}的幕后花絮。`)],
  social_proof: [(name, formal) => (formal ? `诚挚期待您对${name}的宝贵意见。` : `你对${name}的每句评价，都是我们的动力。`)],
  interactive: [
    (name, formal) =>
      formal ? `关于${name}，您最想了解什么？欢迎在评论区留言。` : `${name}，你最好奇的是什么？评论区告诉我们吧！`,
  ],
};

// आप throughout, more formal words when formal. No एक: the claim check reads Hindi number words.
const HI_HOOKS: Hooks = {
  informative: [
    (name, formal) =>
      formal ? `${name} के बारे में जानने योग्य मुख्य बातें यहाँ हैं।` : `${name}: ज़रूरी बातें, आसान शब्दों में।`,
  ],
  entertaining: [
    (name, formal) =>
      formal ? `आपके दिन में थोड़ी मुस्कान: ${name}।` : `${name} के बारे में सुना और चेहरे पर मुस्कान आ गई।`,
  ],
  inspirational: [
    (name, formal) =>
      formal
        ? `हर बड़ी मंज़िल छोटे कदमों से शुरू होती है। ${name} आपके साथ है।`
        : `छोटे-छोटे कदम दूर तक ले जाते हैं। अगला कदम ${name} के साथ उठाइए।`,
  ],
  promotional: [
    (name, formal) => (formal ? `${name}: ऐसा ऑफ़र जो आपके ध्यान के योग्य है।` : `आपकी जेब के लिए अच्छी ख़बर: ${name}।`),
  ],
  announcement: [(name, formal) => (formal ? `हमें ${name} की घोषणा करते हुए हर्ष है।` : `बड़ी ख़बर: ${name}।`)],
  behind_the_scenes: [
    (name, formal) =>
      formal ? `${name} की तैयारी की झलक, पर्दे के पीछे से।` : `चलिए, ${name} के पर्दे के पीछे झाँकते हैं।`,
  ],
  social_proof: [
    (name, formal) =>
      formal ? `${name} पर आपकी राय जानकर हमें प्रसन्नता होगी।` : `${name} के बारे में आपके शब्द हमारे लिए बहुत मायने रखते हैं।`,
  ],
  interactive: [
    (name, formal) =>
      formal
        ? `${name} के बारे में आप सबसे अधिक क्या जानना चाहेंगे? कमेंट में बताइए।`
        : `${name} की कौन-सी बात आपको सबसे दिलचस्प लगती है? कमेंट में बताइए!`,
  ],
};

const HOOKS: Record<string, Hooks> = { en: EN_HOOKS, ko: KO_HOOKS, es: ES_HOOKS, ja: JA_HOOKS, zh: ZH_HOOKS, hi: HI_HOOKS };

/** The offline writer's openings for a type in a language, one per shape it has; empty when it has none. */
function hooksFor(type: ContentType, language: string): Hook[] {
  // Same language rule as the writer's words, so a zh-Hant or zh-TW post,
  // which the writer writes in English, does not open in simplified Chinese.
  const native = nativeLanguage(language);
  return (native ? HOOKS[native]?.[type] : undefined) ?? [];
}

/**
 * The offline writer's opening line for a type, in each content language, and
 * the shape it takes; null for other languages or when no type was asked for,
 * so the writer keeps its usual opening. `shape` is the post's place in the
 * campaign, so the posts of a campaign open in different ways where the
 * language has more than one. `name` holds no numbers, so a hook never states
 * a fact.
 */
export function contentTypeOpening(
  type: ContentType | null | undefined,
  language: string,
  name: string,
  formal: boolean,
  shape = 0,
  /** Whether the post states a date: "Save the date" needs one, else the announcement opens with the news. */
  hasDate = true,
): { text: string; shape: string } | null {
  if (!type) return null;
  const hooks = hooksFor(type, language);
  if (hooks.length === 0) return null;
  const wrapped = ((shape % hooks.length) + hooks.length) % hooks.length;
  const at = type === "announcement" && wrapped === 1 && !hasDate ? 0 : wrapped;
  return { text: hooks[at]!(name, formal), shape: MOCK_SHAPES[type][at] ?? MOCK_SHAPES[type][0]! };
}

/** The opening line alone (see contentTypeOpening). */
export function contentTypeHook(
  type: ContentType | null | undefined,
  language: string,
  name: string,
  formal: boolean,
  shape = 0,
  hasDate = true,
): string | null {
  return contentTypeOpening(type, language, name, formal, shape, hasDate)?.text ?? null;
}

/** Every opening the offline writer may give a type in a language, for tests that do not know a post's place. */
export function contentTypeHooks(type: ContentType, language: string, name: string, formal: boolean): string[] {
  return hooksFor(type, language).map((hook) => hook(name, formal));
}
