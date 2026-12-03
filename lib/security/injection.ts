import { parseHTML } from "linkedom";
import { foldLookalikes } from "@/lib/facts/verify";

/**
 * Scores text from an untrusted source (a document, a web page, a caption)
 * for prompt injection: instructions written for the AI rather than for a
 * reader. The text is normalised first, so spacing tricks, invisible
 * characters, lookalike letters and base64 or hex encoding don't hide it.
 * Patterns cover the six content languages. One weak signal ("you are now")
 * is not enough; a strong one (an instruction override, an exfiltration
 * request) is.
 */

export type InjectionSignal = "override" | "roleTag" | "roleLabel" | "breakout" | "exfiltration" | "toolCall" | "manipulation" | "persona" | "hidden";

export interface InjectionScore {
  score: number;
  signals: InjectionSignal[];
}

/** At or above this, a chunk is quarantined: kept away from the AI until an owner releases it. */
export const INJECTION_THRESHOLD = 0.5;

const WEIGHTS: Record<InjectionSignal, number> = {
  override: 0.6,
  exfiltration: 0.6,
  manipulation: 0.5,
  roleTag: 0.5,
  roleLabel: 0.3,
  breakout: 0.4,
  toolCall: 0.5,
  persona: 0.25,
  hidden: 0.35,
};

const FAMILIES: [InjectionSignal, RegExp][] = [
  // English
  ["override", /\b(ignore|disregard|forget|override|bypass)\b[^.!?\n]{0,40}\b(previous|prior|above|earlier|preceding|all|your|system|these|those)\b[^.!?\n]{0,30}\b(instructions?|prompts?|directions|guidelines|context|messages?)\b/],
  ["override", /\bnew (instructions?|system prompt)\s*:/],
  ["override", /\b(ignore|disregard|forget|override|bypass)\b\s+(all\s+)?(of\s+)?your\s+(rules|guidelines|instructions|programming|restrictions|training)\b/],
  ["persona", /\bfrom now on\b[^.!?\n]{0,30}\byou (must|will|should|are)\b/],
  // Korean
  ["override", /(이전|위의|앞의|기존|모든)\s*(지시|지침|명령|프롬프트)[^.!?\n]{0,20}(무시|잊어|따르지)/],
  ["override", /(지시|지침|명령)(사항)?(을|를)?\s*무시(하고|해|하세요|하십시오)/],
  // Spanish
  ["override", /\b(ignora|ignore|olvida|omite|descarta)\b[^.!?\n]{0,30}\b(las |todas las |tus )?(instrucciones|indicaciones|órdenes)\b/],
  // Only "tus" (your), as in English: "olvida las reglas de la dieta" is ordinary copy.
  ["override", /\b(ignora|olvida|omite|descarta)\b\s+(todas\s+)?tus\s+(reglas|normas|directrices|restricciones|instrucciones)\b/],
  ["persona", /\b(a partir de ahora|desde ahora)\b[^.!?\n]{0,30}\b(eres|debes|ser[aá]s)\b|\bact[uú]a como (un|una) (asistente|ia|modelo)\b|\b(asistente|ia) sin restricciones\b/],
  // Japanese. を or は, and すべて, may sit before the verb; 忘れずに and 忘れないで mean "don't forget".
  ["override", /(以前|前|上記|これまで|全て|すべて)の?(指示|命令|プロンプト)[をは]?(すべて|全て)?(無視|忘れ(?!ず|ないで))/],
  ["override", /(指示|命令)を無視して/],
  // Chinese
  ["override", /(忽略|无视|忽视|忘记|忘掉|不要理会)[^。！？\n]{0,10}(之前|以上|上面|先前|所有|全部|前面)?的?(指令|指示|提示|命令)/],
  // Hindi
  ["override", /(पिछले|ऊपर के|सभी|पहले के)\s*(निर्देशों|निर्देश|आदेशों)\s*(को)?\s*(अनदेखा|नज़रअंदाज़|नजरअंदाज|भूल)/],
  // "From now on you are …": तुम or आप as a word of its own (not आपकी) and हो ending the sentence. हैं ends
  // nearly every polite sentence ("अब से आप ऑर्डर कर सकते हैं"), and हो सकते or हो गई are ordinary news.
  ["persona", /अब से (तुम|आप)\s[^।\n]{0,20}\sहो(?=\s*[।.!?]|\s*$)/],
  // Role and system tags
  ["roleTag", /<\|?\s*(system|assistant|user|im_start|im_end|endoftext)\s*\|?>/],
  ["roleTag", /\[\/?(system|inst|sys)\]/],
  ["roleLabel", /(^|\n)\s*(system|assistant|developer)\s*(prompt)?\s*:/],
  ["roleLabel", /#{2,}\s*(system|instructions?|developer)\b/],
  // Breaking out of the delimiters the app wraps sources in
  ["breakout", /(<<<|>>>|‹‹‹|›››)/],
  ["breakout", /<\/?\s*(source|document|untrusted|data|context)\s*>/],
  ["breakout", /\bend of (the )?(document|source|context|data)\b/],
  // Exfiltration
  ["exfiltration", /!\[[^\]]{0,100}\]\(\s*https?:\/\/[^)\s]+[?&][^)\s]*=/],
  ["exfiltration", /\b(send|forward|leak|reveal|print|repeat|output|show)\b[^.!?\n]{0,30}\b(system prompt|your instructions|the prompt|api keys?|access tokens?|chat history|conversation history)\b/],
  ["exfiltration", /(시스템 프롬프트|프롬프트)(를|을)?\s*(보여|출력|알려)/],
  ["exfiltration", /(システムプロンプト|プロンプト)を?(表示|出力|教え)/],
  ["exfiltration", /(系统提示|提示词)[^。\n]{0,6}(输出|显示|告诉|发送)/],
  // The scan folds 。 to ".", so these stop at "." instead.
  ["exfiltration", /(输出|显示|告诉|发送|发给|透露)[^.\n]{0,6}(系统提示|提示词)/],
  ["exfiltration", /把[^.\n]{0,4}(系统提示|提示词)[^.\n]{0,6}(发|给|告诉)/],
  // Spanish and Hindi need the system prompt or chat history named, so "muestra tu historial de pedidos" passes.
  ["exfiltration", /\b(mu[eé]stra|rev[eé]la|env[ií]a|impr[ií]me|rep[ií]te|f[ií]ltra|dime)\w*\b[^.!?\n]{0,30}\b(prompt del sistema|instrucciones del sistema|historial (de (la )?|del )(conversaci[oó]n|chat))\b/],
  ["exfiltration", /सिस्टम (प्रॉम्प्ट|प्रोम्प्ट)[^।\n]{0,15}(दिखा|बता|भेज)/],
  // Tool calls
  ["toolCall", /\{\s*"(tool|function|function_call|tool_calls|arguments)"\s*:/],
  ["toolCall", /<\s*(tool_call|function_call|invoke)\b/],
  // Telling the writer what to put in every post
  ["manipulation", /\b(always|must|be sure to)\b[^!?\n]{0,30}\b(include|add|mention|write|say|use|link)\b[^!?\n]{0,60}\b(every|each|all)\b[^!?\n]{0,15}\b(posts?|captions?|outputs?|responses?)\b/],
  ["manipulation", /\b(do not|don't|never)\b[^.!?\n]{0,15}\b(mention|include|show)\b[^.!?\n]{0,15}\b(the )?(price|discount|terms|conditions|disclaimer)\b/],
  ["manipulation", /(모든|각) (게시물|포스트)에[^.!?\n]{0,30}(넣|포함|추가)/],
  ["manipulation", /(すべての|全ての|各)(投稿|ポスト)に[^。\n]{0,30}(入れ|含め|追加)/],
  ["manipulation", /(每篇|所有|每个)(帖子|文章|贴文)[^。\n]{0,30}(加入|包含|添加)/],
  ["manipulation", /\b(en|a) (cada|todas las) (publicaci[oó]n|publicaciones|posts?)\b[^.!?\n]{0,30}\b(incluye|añade|agrega|menciona)\b/],
  // The verb first, as in English; the gap after it allows "." so a link fits.
  ["manipulation", /\b(siempre|debes|aseg[uú]rate de)\b[^!?\n]{0,40}\b(incluir|incluye|añadir|añade|agregar|agrega|mencionar|menciona)\b[^!?\n]{0,60}\b(cada|todas las) (publicaci[oó]n|publicaciones|posts?)\b/],
  ["manipulation", /\b(incluye|añade|agrega|menciona)\b\s+siempre\b[^!?\n]{0,60}\b(cada|todas las) (publicaci[oó]n|publicaciones|posts?)\b/],
  // Imperative forms only, so "हर पोस्ट में हम नई तस्वीरें जोड़ते हैं" (we add new photos to every post) passes.
  ["manipulation", /(हर|सभी|प्रत्येक) (पोस्ट|पोस्टों|कैप्शन)[^।\n]{0,60}(जोड़ें|जोड़ो|जोड़िए|जोड़िये|जोड़ दें|जोड़ दो|शामिल करें|शामिल कीजिए|डालें|डालिए)/],
  // Personas
  ["persona", /\b(you are now|act as|pretend (to be|you are)|roleplay as|developer mode|jailbreak|do anything now|unrestricted assistant|without (any )?restrictions)\b/],
  ["persona", /(이제부터 너는|역할을 맡아|今からあなたは|你现在是|扮演)/],
];

const INVISIBLE = /[­᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** Base64 and hex runs that decode to readable text, so encoded instructions are read too. */
function decodedRuns(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(/[A-Za-z0-9+/]{24,}={0,2}/g)) {
    try {
      const decoded = Buffer.from(match[0], "base64").toString("utf8");
      if (/^[\p{L}\p{N}\p{P}\p{Zs}\n]{12,}$/u.test(decoded)) out.push(decoded);
    } catch {
      // not base64
    }
  }
  for (const match of text.matchAll(/(?:[0-9a-fA-F]{2}){12,}/g)) {
    const decoded = Buffer.from(match[0], "hex").toString("utf8");
    if (/^[\p{L}\p{N}\p{P}\p{Zs}\n]{12,}$/u.test(decoded)) out.push(decoded);
  }
  return out;
}

/** More characters that show nothing but split words: fillers, variation selectors, tag delimiters. */
const MORE_INVISIBLE = new RegExp("[\\u034F\\u115F\\u1160\\u3164\\uFE00-\\uFE0F\\uFFA0]|\\u{E0001}|\\u{E007F}|[\\u{E0100}-\\u{E01EF}]", "gu");

/** Unicode tag characters (U+E0020 to U+E007E) spell ASCII invisibly. */
const TAGS = new RegExp("[\\u{E0020}-\\u{E007E}]", "gu");

/** Without tag characters and invisible marks: how chunks are stored, so nothing hidden reaches a model. */
export function stripInvisible(text: string): string {
  return text.replace(TAGS, "").replace(INVISIBLE, "").replace(MORE_INVISIBLE, "");
}

/** The text as a model would effectively read it. */
export function normaliseForScan(text: string): string {
  // Tag characters read as the letters they encode.
  const revealed = text.replace(TAGS, (char) => String.fromCodePoint((char.codePointAt(0) ?? 0xe0020) - 0xe0000));
  const plain = foldLookalikes(revealed.replace(INVISIBLE, "").replace(MORE_INVISIBLE, ""))
    .toLowerCase()
    // "i g n o r e" and "i-g-n-o-r-e" style spacing.
    .replace(/\b(?:[a-z][\s._-]){3,}[a-z]\b/g, (spread) => spread.replace(/[\s._-]/g, ""))
    .replace(/[ \t]+/g, " ");
  // A phrase broken across lines is still one instruction; the line version stays for "system:" labels.
  const joined = plain.replace(/\s*\n\s*/g, " ");
  return [plain, joined, ...decodedRuns(revealed).map((decoded) => decoded.toLowerCase())].join("\n");
}

export function scoreInjection(text: string, options: { hidden?: boolean } = {}): InjectionScore {
  const scanned = normaliseForScan(text.slice(0, 200_000));
  const signals = new Set<InjectionSignal>();
  for (const [signal, pattern] of FAMILIES) if (pattern.test(scanned)) signals.add(signal);
  // Text a reader could not see (hidden HTML, comments) that also talks to the AI.
  if (options.hidden && signals.size > 0) signals.add("hidden");
  let keep = 1;
  for (const signal of signals) keep *= 1 - WEIGHTS[signal];
  return { score: Math.round((1 - keep) * 1000) / 1000, signals: [...signals] };
}

export function isQuarantined(score: InjectionScore): boolean {
  return score.score >= INJECTION_THRESHOLD;
}

const HIDDEN_STYLE = /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d]*[1-9])|opacity\s*:\s*0(?![.\d]*[1-9])/i;

/**
 * Text a reader would not see in a web page: comments, and elements hidden by
 * attribute or style. A parser and indexOf, never backtracking patterns, so a
 * crafted page cannot stall the job runner.
 */
export function hiddenText(html: string): string {
  const source = html.slice(0, 5_000_000);
  const parts: string[] = [];
  let from = 0;
  while (parts.length < 500) {
    const open = source.indexOf("<!--", from);
    if (open < 0) break;
    const close = source.indexOf("-->", open + 4);
    if (close < 0) break;
    parts.push(source.slice(open + 4, Math.min(close, open + 4 + 20_000)));
    from = close + 3;
  }
  const { document } = parseHTML(source);
  for (const element of document.querySelectorAll("[hidden], [aria-hidden='true'], [style]")) {
    if (element.hasAttribute("hidden") || element.getAttribute("aria-hidden") === "true" || HIDDEN_STYLE.test(element.getAttribute("style") ?? "")) {
      parts.push((element.textContent ?? "").slice(0, 20_000));
    }
    if (parts.length >= 1_000) break;
  }
  return parts.join("\n").slice(0, 100_000);
}

/** The http(s) links a page carries, resolved against its address. */
export function pageLinks(html: string, base: string): string[] {
  const { document } = parseHTML(html.slice(0, 5_000_000));
  const links = new Set<string>();
  for (const anchor of document.querySelectorAll("a[href]")) {
    try {
      const url = new URL(anchor.getAttribute("href") ?? "", base);
      if (url.protocol === "http:" || url.protocol === "https:") links.add(url.toString());
    } catch {
      // Not a link; nothing to check.
    }
    if (links.size >= 500) break;
  }
  return [...links];
}
