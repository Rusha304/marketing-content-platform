/**
 * Whether a library image may be offered as a post's photo, judged only from
 * what is stored with it (the vision model's description and role), so it
 * holds for images uploaded before this rule. An image that is mostly words
 * (a flyer, a sign, a text card) or a stand-in (a plain block of colour, a
 * test image) shows words the post cannot vouch for: it is offered only when
 * those words belong to this campaign. Product and people photos stay photos
 * whatever their packaging or clothes say.
 */

export interface PhotoCandidate {
  role: string | null;
  description: string | null;
}

export interface CampaignWords {
  name: string;
  keyMessage: string | null;
}

const PLACEHOLDER = /\b(?:placeholder|lorem ipsum|dummy (?:text|image)|test (?:image|graphic|card|file|pattern)|sample (?:image|text|graphic))\b/iu;

// Visible words as a description quotes them. A single quote opens and closes
// only away from letters, so "the shop's sign" is not read as a quote.
const QUOTED = /["“]([^"”\n]+)["”]|(?<!\p{L})['‘]([^\n]+?)['’](?!\p{L})|[「『]([^」』\n]+)[」』]/gu;

// "A close-up photo of …" says how it was taken; the subject follows.
const LEAD_IN = /^(?:(?:a|an|the)\s+)?(?:[\p{L}-]+\s+){0,2}?(?:photo(?:graph)?|image|picture|shot|close-?up|view|graphic|render(?:ing)?)\s+(?:of|showing|featuring)\s+/iu;

// Where the subject ends: what it carries, where it sits or what it is made of.
const SUBJECT_END =
  /\s(?:with|showing|featuring|displaying|reading|saying|says|spelling|bearing|holding|that|which|who|of|on|in|at|against|over|under|beside|near|next|and|set|placed|surrounded|framed)\s|[,;:()–—]/iu;

/** Words as the main subject: a sign, a label, a flyer, a line of text. */
const WORDS_SUBJECT =
  /\b(?:texts?|words?|letters|lettering|typography|typographic|headline|slogan|quote|caption|signs?|signage|signboard|labels?|banner|poster|flyer|leaflet|brochure|menu|screenshot|placeholder|wordmark|announcement|advert(?:isement)?)\b/u;

/** A flat shape as the whole subject; plain only with a word for its colour or flatness ("a town square" is a place). */
const PLAIN_SHAPE = /^(?:square|rectangle|block|swatch|background|backdrop|gradient)$/u;
const PLAIN_CUE =
  /\b(?:plain|solid|blank|flat|empty|red|orange|yellow|green|blue|navy|teal|cyan|purple|violet|magenta|pink|white|black|gr[ae]y|beige|cream|brown|gold|silver|coral|peach|mint)\b/u;

/** The offline describer names the file and nothing else ("Image brochure.png (800×600)."): no picture is described. */
const FILE_NAME_ONLY = /^image\s+\S+\.(?:png|jpe?g|webp|gif)\b/iu;

/** A description that mentions words anywhere ("with the words", "reading", "a sign"). */
const WORDS_ANYWHERE = /\b(?:texts?|words?|reading|says|lettering|typography|headline|slogan|signs?|labels?|banner|poster|flyer|menu|screenshot|placeholder)\b/iu;

/** What the description's first sentence is about, lower-cased, quoted words left out. */
function subjectOf(description: string): string {
  const first = description.replace(QUOTED, " ").split(/[.!?\n]/u)[0] ?? "";
  const lead = first.trim().replace(LEAD_IN, "");
  return (lead.split(SUBJECT_END)[0] ?? "").trim().toLowerCase();
}

/** True when the image is mostly words or a stand-in rather than a picture of something. */
export function mostlyWords(asset: PhotoCandidate): boolean {
  const description = asset.description?.trim();
  // The vision model files flyers and posters as "graphic", and drawings too: a graphic is mostly
  // words when its description says it shows any (quoted words, text, a sign...), or says nothing.
  if (asset.role === "graphic") return !description || new RegExp(QUOTED.source, "u").test(description) || WORDS_ANYWHERE.test(description) || PLAIN_SHAPE.test(subjectOf(description).split(/\s+/u).at(-1) ?? "");
  if (!description || FILE_NAME_ONLY.test(description)) return false;
  const subject = subjectOf(description);
  const head = subject.split(/\s+/u).at(-1) ?? "";
  return WORDS_SUBJECT.test(subject) || (PLAIN_SHAPE.test(head) && PLAIN_CUE.test(subject));
}

// Words that say nothing about which campaign an image belongs to.
const STOP = new Set(
  (
    "the and with for from this that these our your you are its was has have into onto out " +
    "word words text reading says saying letters lettering sign label poster flyer banner graphic image photo picture " +
    "square rectangle block background white black bold colour color plain solid large small " +
    "sale sales off discount offer offers deal deals new now today free special limited save get buy shop store open big best more only all"
  ).split(" "),
);

const LATIN = /^[a-z0-9]+$/u;

/** The words of a text worth matching, plurals folded ("weekends" is "weekend"). */
function tokens(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => (LATIN.test(word) ? word.length >= 3 : word.length >= 2) && !STOP.has(word))
    .map((word) => (LATIN.test(word) && word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word));
}

/** True when the image's words (those it quotes, else its description) share a telling word with the campaign. */
export function wordsMatchCampaign(description: string | null, campaign: CampaignWords): boolean {
  if (!description) return false;
  const quoted = [...description.matchAll(QUOTED)].map((match) => match[1] ?? match[2] ?? match[3] ?? "");
  const own = `${campaign.name} ${campaign.keyMessage ?? ""}`.normalize("NFKC").toLowerCase();
  const ownWords = new Set(tokens(own));
  // Korean joins particles to words, so its words are found inside the campaign's text.
  return tokens(quoted.length ? quoted.join(" ") : description).some((word) => ownWords.has(word) || (!LATIN.test(word) && own.includes(word)));
}

/**
 * Whether an image may be offered as a post's photo for this campaign. Never
 * a logo or a texture, never a placeholder; an image that is mostly words
 * only when its words are this campaign's.
 */
export function offeredAsPhoto(asset: PhotoCandidate, campaign: CampaignWords): boolean {
  if (asset.role === "logo" || asset.role === "texture") return false;
  if (asset.description && PLACEHOLDER.test(asset.description)) return false;
  if (asset.role === "product" || asset.role === "people") return true;
  return !mostlyWords(asset) || wordsMatchCampaign(asset.description, campaign);
}
