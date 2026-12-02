import { match } from "@formatjs/intl-localematcher";
import Negotiator from "negotiator";
import { cookies, headers } from "next/headers";
import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import { defaultLocale, LOCALE_COOKIE, locales, type AppLocale } from "./config";

const loaders = {
  en: () => import("../messages/en.json"),
  ko: () => import("../messages/ko.json"),
} satisfies Record<AppLocale, () => Promise<unknown>>;

async function negotiate(): Promise<AppLocale> {
  const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (hasLocale(locales, fromCookie)) return fromCookie;

  const acceptLanguage = (await headers()).get("accept-language") ?? undefined;
  const languages = new Negotiator({
    headers: { "accept-language": acceptLanguage },
  }).languages();
  try {
    const matched = match(languages, [...locales], defaultLocale);
    return hasLocale(locales, matched) ? matched : defaultLocale;
  } catch {
    return defaultLocale;
  }
}

export default getRequestConfig(async ({ locale: requested }) => {
  const locale = hasLocale(locales, requested) ? requested : await negotiate();
  return {
    locale,
    messages: (await loaders[locale]()).default,
    timeZone: "UTC",
  };
});
