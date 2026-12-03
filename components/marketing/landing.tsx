import { ArrowRightIcon, BadgeCheckIcon, CheckIcon } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { BrandMark } from "@/components/app/app-sidebar";
import { LanguageSwitcher } from "@/components/app/language-switcher";
import { ThemeMenu } from "@/components/app/theme-menu";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "cn";

/*
 * The product page, laid out to the taste-skill rules: an opaque 72 px nav,
 * a hero that is exactly one screen, sections separated only by background or
 * space, one filled button per view (in the accent), type at 400 and 500, and
 * nothing under 13 px. The hero enters once; everything else stays still.
 */

const WRAP = "mx-auto w-full max-w-[1280px] px-6 md:px-20";
/** 44 px tall, 16 px label, 24 px side padding. */
const BUTTON = "h-11 gap-2 px-6 text-base";

const FEATURES = ["facts", "languages", "graphics", "approvals", "publishing", "analytics"] as const;
const SECURITY = ["files", "prompts", "access", "rows"] as const;

/** One offer written for four markets. The copy is sample post content, so it is not translated. */
const SAMPLES = [
  { lang: "en", label: "English", text: "Sourdough at ₩6,500, 20% off until April 30. Pre-order a loaf and pick it up in store." },
  { lang: "ko", label: "한국어", text: "사워도우 6,500원, 4월 30일까지 20% 할인해요. 미리 주문하고 매장에서 받아 가세요." },
  { lang: "ja", label: "日本語", text: "サワードウ 6,500ウォン、4月30日まで20%オフです。ご予約のうえ店頭でお受け取りください。" },
  { lang: "es", label: "Español", text: "Pan de masa madre a 6500 ₩, con un 20 % de descuento hasta el 30 de abril. Resérvalo y recógelo en la tienda." },
] as const;

/** Relative bar lengths for the analytics still; it shows the shape of the board, not figures. */
const SHAPE = [
  { key: "entertaining", share: 100, color: "var(--chart-2)" },
  { key: "informative", share: 64, color: "var(--chart-1)" },
  { key: "inspirational", share: 47, color: "var(--chart-3)" },
  { key: "promotional", share: 19, color: "var(--chart-4)" },
] as const;

type T = Awaited<ReturnType<typeof getTranslations<"landing">>>;

export async function Landing() {
  const t = await getTranslations("landing");
  const common = await getTranslations("common");
  const year = new Date().getFullYear();

  return (
    <div className="flex flex-1 flex-col">
      <header className="fixed inset-x-0 top-0 z-30 h-14 border-b bg-background md:h-[72px]">
        <div className={cn(WRAP, "flex h-full items-center gap-8")}>
          <Link href="/" className="flex items-center gap-2.5 font-medium tracking-tight">
            <BrandMark />
            <span className="sr-only sm:not-sr-only">{common("appName")}</span>
          </Link>
          <nav aria-label={t("nav.label")} className="hidden items-center gap-6 text-sm text-muted-foreground lg:flex">
            {(["features", "languages", "security"] as const).map((key) => (
              <a key={key} href={`#${key}`} className="transition-colors duration-150 hover:text-foreground">
                {t(`nav.${key}`)}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <LanguageSwitcher className="hidden md:flex" />
            <ThemeMenu />
            <Link href="/login" className="px-2 text-sm font-medium transition-colors duration-150 hover:text-brand-strong">
              {t("nav.signIn")}
            </Link>
            <Link href="/signup" className={buttonVariants({ variant: "outline", className: cn(BUTTON, "hidden md:inline-flex") })}>
              {t("nav.cta")}
            </Link>
          </div>
        </div>
      </header>

      <main id="main" className="flex flex-1 flex-col">
        <section aria-labelledby="hero-title" className="relative h-svh min-h-[40rem] overflow-hidden">
          <div aria-hidden className="bg-grid absolute inset-0 [mask-image:radial-gradient(ellipse_at_top_left,black_25%,transparent_65%)]" />
          <div className={cn(WRAP, "relative grid h-full grid-cols-1 content-start items-start gap-6 pt-24 md:pt-[120px] lg:grid-cols-12")}>
            <div className="flex flex-col lg:col-span-6">
              <h1
                id="hero-title"
                className="max-w-[13ch] text-[2.375rem] leading-[1.05] font-medium tracking-[-0.035em] text-balance animate-hero-rise md:text-[4.5rem]"
              >
                {t("hero.title")}
              </h1>
              <p className="mt-6 max-w-[52ch] text-lg leading-relaxed text-pretty text-muted-foreground animate-hero-fade-up [animation-delay:160ms] md:text-xl">
                {t("hero.body")}
              </p>
              <div className="mt-10 flex flex-wrap gap-3 animate-hero-fade-up [animation-delay:240ms]">
                <Link
                  href="/signup"
                  className={buttonVariants({ className: cn(BUTTON, "bg-brand-fill text-brand-fill-foreground hover:bg-brand-fill/90") })}
                >
                  {t("hero.primary")}
                  <ArrowRightIcon aria-hidden />
                </Link>
                <Link href="/login" className={buttonVariants({ variant: "outline", className: BUTTON })}>
                  {t("hero.secondary")}
                </Link>
              </div>
              <p className="mt-8 flex items-center gap-2 text-sm text-muted-foreground animate-hero-fade-up [animation-delay:320ms]">
                <CheckIcon aria-hidden className="size-4 shrink-0 text-brand-strong" />
                {t("hero.fact")}
              </p>
            </div>
            <div className="hidden animate-hero-fade-up [animation-delay:200ms] lg:col-span-6 lg:block">
              <ProductPreview t={t} />
            </div>
          </div>
        </section>

        <section id="features" aria-labelledby="features-title" className="scroll-mt-[72px] bg-muted/50 py-24 md:py-32">
          <div className={cn(WRAP, "grid grid-cols-1 gap-6 lg:grid-cols-12")}>
            {/* On phones the product opens this section instead of crowding the hero. */}
            <div className="mb-10 lg:hidden">
              <ProductPreview t={t} />
            </div>
            <div className="flex flex-col gap-4 lg:col-span-4">
              <h2 id="features-title" className="text-[1.875rem] leading-tight font-medium tracking-[-0.025em] md:text-5xl">
                {t("features.title")}
              </h2>
              <p className="max-w-[46ch] text-base leading-relaxed text-muted-foreground">{t("features.body")}</p>
            </div>
            <ul className="mt-8 grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:col-span-8 lg:mt-0">
              {FEATURES.map((key) => (
                <li key={key} className="flex flex-col gap-2">
                  <h3 className="text-lg font-medium md:text-xl">{t(`features.${key}.title`)}</h3>
                  <p className="max-w-[46ch] text-base leading-relaxed text-muted-foreground">{t(`features.${key}.body`)}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="languages" aria-labelledby="languages-title" className="scroll-mt-[72px] py-24 md:py-32">
          <div className={cn(WRAP, "grid grid-cols-1 gap-6 lg:grid-cols-12")}>
            <div className="flex flex-col gap-4 lg:col-span-5">
              <h2 id="languages-title" className="text-[1.875rem] leading-tight font-medium tracking-[-0.025em] md:text-5xl">
                {t("languages.title")}
              </h2>
              <p className="max-w-[46ch] text-base leading-relaxed text-muted-foreground">{t("languages.body")}</p>
              <p className="text-sm text-muted-foreground">{t("languages.list")}</p>
            </div>
            <ul className="mt-8 grid gap-3 sm:grid-cols-2 sm:gap-6 lg:col-span-7 lg:mt-0">
              {SAMPLES.map((sample) => (
                <li key={sample.lang} className="flex flex-col gap-3 rounded-xl border bg-card p-6">
                  <span className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span lang={sample.lang} className="font-medium">
                      {sample.label}
                    </span>
                    <span className="text-muted-foreground">{t(`languages.notes.${sample.lang}`)}</span>
                  </span>
                  <p lang={sample.lang} className="text-base leading-relaxed">
                    {sample.text}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="analytics-title" className="bg-muted/50 py-24 md:py-32">
          <div className={cn(WRAP, "grid grid-cols-1 gap-6 lg:grid-cols-12")}>
            <div className="flex flex-col gap-4 lg:col-span-5">
              <h2 id="analytics-title" className="text-[1.875rem] leading-tight font-medium tracking-[-0.025em] md:text-5xl">
                {t("analytics.title")}
              </h2>
              <p className="max-w-[46ch] text-base leading-relaxed text-muted-foreground">{t("analytics.body")}</p>
            </div>
            <div aria-hidden className="mt-8 flex flex-col gap-6 rounded-xl border bg-card p-6 lg:col-span-7 lg:mt-0">
              <span className="text-sm font-medium">{t("analytics.chartTitle")}</span>
              <ul className="flex flex-col gap-4">
                {SHAPE.map((item) => (
                  <li key={item.key} className="grid grid-cols-[8rem_1fr] items-center gap-4 text-sm">
                    <span className="truncate text-muted-foreground">{t(`analytics.types.${item.key}`)}</span>
                    <span className="h-2.5 overflow-hidden rounded-full bg-muted">
                      <span className="block h-full rounded-full" style={{ width: `${item.share}%`, background: item.color }} />
                    </span>
                  </li>
                ))}
              </ul>
              <span className="text-sm">{t("analytics.suggestion")}</span>
            </div>
          </div>
        </section>

        <section id="security" aria-labelledby="security-title" className="scroll-mt-[72px] py-24 md:py-32">
          <div className={WRAP}>
            <div className="flex max-w-[46ch] flex-col gap-4">
              <h2 id="security-title" className="text-[1.875rem] leading-tight font-medium tracking-[-0.025em] md:text-5xl">
                {t("security.title")}
              </h2>
              <p className="text-base leading-relaxed text-muted-foreground">{t("security.body")}</p>
            </div>
            <ul className="mt-8 grid gap-x-6 gap-y-10 sm:grid-cols-2 md:mt-12 lg:grid-cols-4">
              {SECURITY.map((key) => (
                <li key={key} className="flex flex-col gap-2">
                  <h3 className="text-lg font-medium md:text-xl">{t(`security.${key}.title`)}</h3>
                  <p className="text-base leading-relaxed text-muted-foreground">{t(`security.${key}.body`)}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="cta-title" className="bg-brand-fill py-24 text-brand-fill-foreground md:py-32">
          <div className={cn(WRAP, "flex flex-col items-start gap-8 md:flex-row md:items-center md:justify-between")}>
            <h2 id="cta-title" className="max-w-[18ch] text-[1.875rem] leading-tight font-medium tracking-[-0.025em] md:text-5xl">
              {t("cta.title")}
            </h2>
            <Link
              href="/signup"
              className="inline-flex h-11 shrink-0 items-center gap-2 rounded-lg bg-background px-6 text-base font-medium text-foreground transition-[background-color,transform] duration-150 ease-(--ease-out) outline-none hover:bg-background/90 focus-visible:ring-3 focus-visible:ring-background/60 active:scale-[0.97] [&_svg]:size-4"
            >
              {t("cta.button")}
              <ArrowRightIcon aria-hidden />
            </Link>
          </div>
        </section>
      </main>

      <footer className={cn(WRAP, "flex flex-wrap items-center justify-between gap-3 py-8 text-sm text-muted-foreground")}>
        <span>{t("footer.copyright", { year, name: common("appName") })}</span>
        <Link href="/privacy" className="underline-offset-4 hover:text-foreground hover:underline">
          {t("footer.privacy")}
        </Link>
      </footer>
    </div>
  );
}

/** A still of the product: one post, the facts it was checked against, its languages and its approval. */
function ProductPreview({ t }: { t: T }) {
  const facts = [
    { value: "₩6,500", where: t("preview.sourceMenu") },
    { value: "20%", where: t("preview.sourceMenu") },
    { value: t("preview.date"), where: t("preview.sourcePage") },
  ];
  return (
    <div aria-hidden className="overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center gap-1.5 border-b bg-muted/60 px-4 py-3">
        <span className="size-2.5 rounded-full bg-foreground/15" />
        <span className="size-2.5 rounded-full bg-foreground/15" />
        <span className="size-2.5 rounded-full bg-foreground/15" />
        <span className="ml-3 truncate text-sm text-muted-foreground">{t("preview.campaign")}</span>
      </div>
      <div className="flex flex-col gap-6 p-6">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">Instagram</span>
          <span className="text-muted-foreground">{t("preview.carousel")}</span>
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 font-medium">
            <CheckIcon className="size-3.5" />
            {t("preview.approved")}
          </span>
          <span className="ml-auto flex gap-1">
            {["EN", "KO", "JA", "ES"].map((code, index) => (
              <span
                key={code}
                className={cn("rounded-md px-2 py-0.5 text-xs font-medium", index === 0 ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}
              >
                {code}
              </span>
            ))}
          </span>
        </div>
        <div className="grid grid-cols-[6.5rem_1fr] gap-5">
          <div className="flex aspect-[4/5] flex-col justify-end rounded-lg bg-[oklch(0.36_0.06_45)] p-3 text-sm leading-tight font-medium text-white">
            {t("preview.graphic")}
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-base font-medium">{t("preview.headline")}</p>
            <p className="text-sm leading-relaxed text-muted-foreground">{t("preview.caption")}</p>
          </div>
        </div>
        <div className="flex flex-col gap-3 border-t pt-5">
          <span className="text-sm text-muted-foreground">{t("preview.checked")}</span>
          <ul className="flex flex-wrap gap-2">
            {facts.map((fact) => (
              <li key={fact.value} className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm">
                <BadgeCheckIcon className="size-4 text-chart-7" />
                <span className="font-medium">{fact.value}</span>
                <span className="text-muted-foreground">{fact.where}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
