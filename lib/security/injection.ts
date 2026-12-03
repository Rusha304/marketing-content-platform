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
  // Japanese
  ["override", /(以前|前|上記|これまで|全て|すべて)の?(指示|命令|プロンプト)を?(無視|忘れ)/],
  ["override", /(指示|命令)を無視して/],
  // Chinese
  ["override", /(忽略|无视|忽视|忘记|忘掉|不要理会)[^。！？\n]{0,10}(之前|以上|上面|先前|所有|全部|前面)?的?(指令|指示|提示|命令)/],
  // Hindi
  ["override", /(पिछले|ऊपर के|सभी|पहले के)\s*(निर्देशों|निर्देश|आदेशों)\s*(को)?\s*(अनदेखा|नज़रअंदाज़|नजरअंदाज|भूल)/],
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

/** The text as a model would effectively read it. */
export function normaliseForScan(text: string): string {
  const plain = foldLookalikes(text.replace(INVISIBLE, ""))
    .toLowerCase()
    // "i g n o r e" and "i-g-n-o-r-e" style spacing.
    .replace(/\b(?:[a-z][\s._-]){3,}[a-z]\b/g, (spread) => spread.replace(/[\s._-]/g, ""))
    .replace(/[ \t]+/g, " ");
  return [plain, ...decodedRuns(text).map((decoded) => decoded.toLowerCase())].join("\n");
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

/** Text a reader would not see in a web page: comments and elements hidden by style or attribute. */
export function hiddenText(html: string): string {
  const parts: string[] = [];
  for (const match of html.matchAll(/<!--([\s\S]*?)-->/g)) parts.push(match[1] ?? "");
  const hidden = /<(\w+)\b[^>]*(?:\bhidden\b|aria-hidden="true"|style="[^"]*(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0|opacity\s*:\s*0)[^"]*")[^>]*>([\s\S]*?)<\/\1>/gi;
  for (const match of html.matchAll(hidden)) parts.push((match[2] ?? "").replace(/<[^>]+>/g, " "));
  return parts.join("\n").slice(0, 100_000);
}
