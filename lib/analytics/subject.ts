import en from "@/messages/en.json";
import ko from "@/messages/ko.json";

const MESSAGES = { en, ko } as const;
const ORDER = ["content_type", "media_kind", "language", "provider", "weekday", "daypart", "tone"];
export type UiLocale = keyof typeof MESSAGES;

/**
 * What a recommendation is about, in each interface language ("Entertaining,
 * Korean"), from its dimension values. Used by the job (for the model's
 * input) and by the pages (for the template wording).
 */
export function subjectOf(recommendation: { value: Record<string, string> }): Record<UiLocale, string> {
  const label = (locale: UiLocale) => {
    const m = MESSAGES[locale];
    // The database keeps object keys in its own order: name the dimensions in a fixed one.
    return Object.entries(recommendation.value)
      .sort(([a], [b]) => ORDER.indexOf(a) - ORDER.indexOf(b))
      .map(([dimension, value]) => {
        switch (dimension) {
          case "content_type":
            return m.contentTypes.types[value as keyof typeof m.contentTypes.types] ?? value;
          case "tone":
            return m.contentTypes.tones[value as keyof typeof m.contentTypes.tones] ?? value;
          case "media_kind":
            return m.insights.mediaKinds[value as keyof typeof m.insights.mediaKinds] ?? value;
          case "daypart":
            return m.insights.dayparts[value as keyof typeof m.insights.dayparts] ?? value;
          case "provider":
            return m.campaigns.channels[value as keyof typeof m.campaigns.channels] ?? value;
          case "language":
            return new Intl.DisplayNames([locale], { type: "language", fallback: "code" }).of(value) ?? value;
          case "weekday":
            return new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2023, 0, 1 + Number(value))));
          default:
            return value;
        }
      })
      .join(", ");
  };
  return { en: label("en"), ko: label("ko") };
}
