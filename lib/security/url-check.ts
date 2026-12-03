import { domainToUnicode } from "node:url";
import { foldLookalikes } from "@/lib/facts/verify";

/**
 * Judges a link before the app follows it or lets a post carry it, without
 * any network call: the tricks used to disguise where a link goes. "block"
 * reasons stop the link; "warn" reasons are shown to a person.
 */

export type UrlReason =
  | "unparseable"
  | "scheme"
  | "tooLong"
  | "credentials"
  | "port"
  | "ipLiteral"
  | "lookalike"
  | "mixedScript"
  | "knownBad"
  | "punycode"
  | "shortener";

const BLOCK: ReadonlySet<UrlReason> = new Set(["unparseable", "scheme", "tooLong", "credentials", "port", "ipLiteral", "lookalike", "mixedScript", "knownBad"]);

export interface UrlVerdict {
  url: string;
  verdict: "ok" | "warn" | "block";
  reasons: UrlReason[];
}

export const MAX_URL_LENGTH = 2_048;

/** Link shorteners hide the real destination. */
const SHORTENERS = new Set([
  "bit.ly", "t.co", "tinyurl.com", "goo.gl", "ow.ly", "is.gd", "buff.ly", "rebrand.ly", "cutt.ly", "shorturl.at", "rb.gy",
  "t.ly", "tiny.cc", "lnkd.in", "s.id", "v.gd", "bl.ink", "short.io", "han.gl", "me2.do", "url.kr", "vo.la",
]);

/** Test-only bad domains, standing in for a reputation service in mock mode and tests. */
const MOCK_BAD = /(^|\.)(phish|malware)\.test$/i;

/** Letters from more than one script in one label ("pаypal" with a Cyrillic а). Han with kana or Hangul is normal. */
function mixedScripts(label: string): boolean {
  const scripts = new Set<string>();
  for (const char of label) {
    if (/[\p{Script=Latin}]/u.test(char)) scripts.add("Latin");
    else if (/[\p{Script=Cyrillic}]/u.test(char)) scripts.add("Cyrillic");
    else if (/[\p{Script=Greek}]/u.test(char)) scripts.add("Greek");
    else if (/[\p{Script=Armenian}]/u.test(char)) scripts.add("Armenian");
    else if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(char)) scripts.add("CJK");
    else if (/[\p{Script=Devanagari}]/u.test(char)) scripts.add("Devanagari");
    else if (/[\p{Script=Arabic}]/u.test(char)) scripts.add("Arabic");
  }
  return scripts.size > 1;
}

function levenshtein(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0]!;
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = previous[j]!;
      previous[j] = Math.min(previous[j]! + 1, previous[j - 1]! + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return previous[b.length]!;
}

/** The registrable-looking part of a host: the last two labels, or three for co.kr-style domains. */
function siteOf(host: string): string {
  const labels = host.toLowerCase().replace(/\.$/, "").split(".");
  const second = labels.at(-2) ?? "";
  const keep = labels.length > 2 && ["co", "com", "or", "ne", "go", "ac", "org", "net", "gov", "edu"].includes(second) && (labels.at(-1)?.length ?? 0) === 2 ? 3 : 2;
  return labels.slice(-keep).join(".");
}

/**
 * Checks one link. `ownDomains` are the business's own sites (from its
 * campaigns and sources): a link that is nearly one of them but not quite is
 * an imitation.
 */
export function checkUrl(raw: string, ownDomains: readonly string[] = []): UrlVerdict {
  const reasons = new Set<UrlReason>();
  const url = raw.trim();
  if (url.length > MAX_URL_LENGTH) reasons.add("tooLong");
  let parsed: URL | null = null;
  try {
    parsed = new URL(url);
  } catch {
    reasons.add("unparseable");
  }
  if (parsed) {
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") reasons.add("scheme");
    if (parsed.username || parsed.password) reasons.add("credentials");
    if (parsed.port && !["80", "443"].includes(parsed.port)) reasons.add("port");
    // The URL parser already turns 2130706433, 0177.0.0.1 and 0x7f.1 into 127.0.0.1.
    const host = parsed.hostname.toLowerCase();
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[")) reasons.add("ipLiteral");
    if (MOCK_BAD.test(host)) reasons.add("knownBad");
    if (SHORTENERS.has(host.replace(/^www\./, ""))) reasons.add("shortener");
    if (host.split(".").some((label) => label.startsWith("xn--"))) {
      reasons.add("punycode");
      const unicode = domainToUnicode(host);
      if (unicode.split(".").some(mixedScripts)) reasons.add("mixedScript");
    }
    // Nearly one of the business's own sites, or the same once lookalike letters are read as Latin.
    const written = siteOf(domainToUnicode(host));
    const folded = siteOf(foldLookalikes(domainToUnicode(host)));
    for (const own of ownDomains) {
      const ownSite = siteOf(own);
      if (!ownSite || written === ownSite) continue;
      if (folded === ownSite || levenshtein(folded, ownSite) <= 2) reasons.add("lookalike");
    }
  }
  const list = [...reasons];
  const verdict = list.some((reason) => BLOCK.has(reason)) ? "block" : list.length ? "warn" : "ok";
  return { url, verdict, reasons: list };
}

/**
 * What to check for an address written in a post: a link as written (https://
 * when it names no scheme), and for an email address or a mailto: link, the
 * site of its domain. An email's "name@" is not a user name hidden in a link.
 */
export function addressToCheck(written: string): string {
  const text = written.trim();
  const email = /^(?:mailto:)?[^\s@/:?#]+@([^\s@/:?#]+)(?:\?\S*)?$/i.exec(text);
  if (email) return `https://${email[1]}`;
  return /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
}

/** The business's own sites, as hosts, from links it entered itself. */
export function ownDomainsFrom(urls: readonly (string | null | undefined)[]): string[] {
  const hosts = new Set<string>();
  for (const url of urls) {
    if (!url) continue;
    try {
      hosts.add(siteOf(new URL(url).hostname));
    } catch {
      // Not a link; nothing to learn from it.
    }
  }
  return [...hosts];
}
