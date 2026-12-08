import { nativeLanguage } from "@/lib/ai/mock-words";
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
  warm: "Tone: warm. Friendly and caring, yet the first sentence still says what matters; never a greeting on its own (\"Hey friends!\").",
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

// Formal is usted; otherwise tú, as Spanish social posts usually are.
const ES_HOOKS: Hooks = {
  informative: (name, formal) =>
    formal ? `Le contamos lo que conviene saber sobre ${name}.` : `Guía rápida: lo que debes saber sobre ${name}.`,
  entertaining: (name, formal) =>
    formal ? `Algo para sonreír hoy: ${name}.` : `POV: te acabas de enterar de ${name} y no puedes dejar de sonreír.`,
  inspirational: (name, formal) =>
    formal
      ? `Las grandes metas empiezan con pasos pequeños. ${name} le acompaña en el camino.`
      : `Paso a paso se llega lejos. Da el siguiente con ${name}.`,
  promotional: (name, formal) => (formal ? `Ofertas que merecen su atención: ${name}.` : `Buenas noticias para tu bolsillo: ${name}.`),
  announcement: (name, formal) => (formal ? `Nos complace anunciar ${name}.` : `Grandes noticias sobre ${name}.`),
  behind_the_scenes: (name, formal) =>
    formal ? `Así preparamos ${name}, detrás de cámaras.` : `Te mostramos lo que pasa detrás de cámaras en ${name}.`,
  social_proof: (name, formal) =>
    formal ? `Nos encantaría conocer su opinión sobre ${name}.` : `Tus palabras sobre ${name} significan mucho para nosotros.`,
  interactive: (name, formal) =>
    formal
      ? `Nos encantaría saber de usted: ¿qué le gustaría saber sobre ${name}?`
      : `¿Qué es lo que más te intriga de ${name}? Cuéntanos en los comentarios.`,
};

// Formal is keigo (ご案内いたします); otherwise です/ます, never plain form. No 一 in
// 一歩 or 一番: the claim check reads Han numerals.
const JA_HOOKS: Hooks = {
  informative: (name, formal) =>
    formal ? `${name}について、知っておきたいポイントをまとめました。` : `${name}、これだけ知っておけば大丈夫です。`,
  entertaining: (name, formal) =>
    formal ? `今日をちょっと楽しく。${name}のお知らせです。` : `${name}の話を聞いて、思わず笑顔になりました。`,
  inspirational: (name, formal) =>
    formal
      ? `小さな歩みが、大きな変化につながります。${name}とともに始めてみませんか。`
      : `少しずつでも前へ。${name}と次の歩みを踏み出しましょう。`,
  promotional: (name, formal) => (formal ? `${name}、見逃せない特典をご案内いたします。` : `${name}、今がチャンスです。`),
  announcement: (name, formal) => (formal ? `${name}についてお知らせいたします。` : `ついに発表です、${name}。`),
  behind_the_scenes: (name, formal) =>
    formal ? `${name}の準備の様子をご紹介いたします。` : `${name}の舞台裏をちょっとだけお見せします。`,
  social_proof: (name, formal) =>
    formal ? `${name}へのご意見・ご感想をお待ちしております。` : `${name}についての皆さんの声が、私たちの励みになっています。`,
  interactive: (name, formal) =>
    formal
      ? `${name}について、特に気になる点は何でしょうか。コメントでお聞かせください。`
      : `${name}、どこが特に気になりますか？コメントで教えてください。`,
};

// Formal is 您; otherwise 你. No 一 (一起, 一点): the claim check reads Han numerals.
const ZH_HOOKS: Hooks = {
  informative: (name, formal) => (formal ? `关于${name}，您需要了解的要点都在这里。` : `${name}，看这篇就够了。`),
  entertaining: (name, formal) => (formal ? `给今天添点乐趣：${name}。` : `听到${name}的消息，忍不住笑出声来。`),
  inspirational: (name, formal) =>
    formal ? `每段旅程都始于脚下。${name}与您同行。` : `积跬步，至千里。带上${name}，继续向前。`,
  promotional: (name, formal) => (formal ? `${name}，诚意优惠，敬请留意。` : `${name}，钱包的好消息来了！`),
  announcement: (name, formal) => (formal ? `我们很高兴宣布：${name}。` : `重磅消息：${name}！`),
  behind_the_scenes: (name, formal) => (formal ? `带您走进${name}的幕后准备。` : `带你看看${name}的幕后花絮。`),
  social_proof: (name, formal) => (formal ? `诚挚期待您对${name}的宝贵意见。` : `你对${name}的每句评价，都是我们的动力。`),
  interactive: (name, formal) =>
    formal ? `关于${name}，您最想了解什么？欢迎在评论区留言。` : `${name}，你最好奇的是什么？评论区告诉我们吧！`,
};

// आप throughout, more formal words when formal. No एक: the claim check reads Hindi number words.
const HI_HOOKS: Hooks = {
  informative: (name, formal) =>
    formal ? `${name} के बारे में जानने योग्य मुख्य बातें यहाँ हैं।` : `${name}: ज़रूरी बातें, आसान शब्दों में।`,
  entertaining: (name, formal) =>
    formal ? `आपके दिन में थोड़ी मुस्कान: ${name}।` : `${name} के बारे में सुना और चेहरे पर मुस्कान आ गई।`,
  inspirational: (name, formal) =>
    formal
      ? `हर बड़ी मंज़िल छोटे कदमों से शुरू होती है। ${name} आपके साथ है।`
      : `छोटे-छोटे कदम दूर तक ले जाते हैं। अगला कदम ${name} के साथ उठाइए।`,
  promotional: (name, formal) => (formal ? `${name}: ऐसा ऑफ़र जो आपके ध्यान के योग्य है।` : `आपकी जेब के लिए अच्छी ख़बर: ${name}।`),
  announcement: (name, formal) => (formal ? `हमें ${name} की घोषणा करते हुए हर्ष है।` : `बड़ी ख़बर: ${name}।`),
  behind_the_scenes: (name, formal) =>
    formal ? `${name} की तैयारी की झलक, पर्दे के पीछे से।` : `चलिए, ${name} के पर्दे के पीछे झाँकते हैं।`,
  social_proof: (name, formal) =>
    formal ? `${name} पर आपकी राय जानकर हमें प्रसन्नता होगी।` : `${name} के बारे में आपके शब्द हमारे लिए बहुत मायने रखते हैं।`,
  interactive: (name, formal) =>
    formal
      ? `${name} के बारे में आप सबसे अधिक क्या जानना चाहेंगे? कमेंट में बताइए।`
      : `${name} की कौन-सी बात आपको सबसे दिलचस्प लगती है? कमेंट में बताइए!`,
};

const HOOKS: Record<string, Hooks> = { en: EN_HOOKS, ko: KO_HOOKS, es: ES_HOOKS, ja: JA_HOOKS, zh: ZH_HOOKS, hi: HI_HOOKS };

/**
 * The offline writer's opening line for a type, in each content language; null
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
  // Same language rule as the writer's words, so a zh-Hant or zh-TW post,
  // which the writer writes in English, does not open in simplified Chinese.
  const native = nativeLanguage(language);
  const hooks = native ? HOOKS[native] : undefined;
  return hooks ? hooks[type](name, formal) : null;
}
