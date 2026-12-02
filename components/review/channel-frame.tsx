"use client";

import {
  BookmarkIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EllipsisIcon,
  ForwardIcon,
  HeartIcon,
  MessageCircleIcon,
  MessageSquareIcon,
  Repeat2Icon,
  SendIcon,
  ThumbsUpIcon,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "cn";
import { CopyText } from "@/components/campaigns/copy-text";
import { Button } from "@/components/ui/button";
import type { Channel } from "@/lib/campaigns/model";

export type FrameCopy = {
  headline: string;
  caption: string;
  cta: string;
  link: string | null;
  hashtags: string[];
};

// One outline for the frame and its skeleton, so nothing shifts when it loads.
// Long words without spaces (Korean under keep-all, say) wrap instead of
// being cut off at 320 px.
const shell =
  "@container mx-auto flex w-full max-w-120 min-w-0 flex-col gap-3 overflow-hidden rounded-lg border bg-card py-3 text-sm text-card-foreground wrap-break-word";

/**
 * A post's copy and graphic arranged the way the channel's feed shows them,
 * for a reviewer. Generic on purpose: no logos or brand colours.
 */
export function ChannelFrame({
  channel,
  language,
  accountName,
  copy,
  graphic,
  slideCount,
  slide,
  onSlide,
}: {
  channel: Channel;
  /** BCP 47 tag of the copy. */
  language: string;
  /** The workspace name, shown as the poster. */
  accountName: string;
  copy: FrameCopy;
  /** The current slide's graphic, already sized to its container's width. */
  graphic: React.ReactNode;
  slideCount: number;
  /** Zero-based. */
  slide: number;
  onSlide: (index: number) => void;
}) {
  const t = useTranslations("frames");
  const post = useTranslations("campaigns.post");
  const channels = useTranslations("campaigns.channels");
  const controls = <SlideControls count={slideCount} slide={slide} onSlide={onSlide} className="px-3" />;
  // The headline is drawn on the graphic; on LinkedIn and Facebook the call to
  // action also sits under it, as posts there often carry one.
  const cta = copy.cta.trim() ? (
    <div lang={language} className="shrink-0 rounded-md bg-muted px-3 py-1.5 text-xs font-medium">
      <CopyText text={copy.cta} />
    </div>
  ) : null;

  return (
    <div
      role="figure"
      aria-label={t("previewLabel", { channel: channels(channel) })}
      className={shell}
      data-testid="channel-frame"
      data-channel={channel}
    >
      {channel === "bluesky" && (
        // The thread layout: avatar in its own column, everything else beside it.
        <div className="flex gap-3 px-3">
          <Avatar name={accountName} />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Name name={accountName} />
            <PostText copy={copy} language={language} />
            <div className="overflow-hidden rounded-lg border">{graphic}</div>
            <SlideControls count={slideCount} slide={slide} onSlide={onSlide} />
            <Actions
              className="justify-between pe-6"
              items={[{ icon: MessageCircleIcon }, { icon: Repeat2Icon }, { icon: HeartIcon }, { icon: EllipsisIcon }]}
            />
          </div>
        </div>
      )}

      {channel === "linkedin" && (
        <>
          <Header name={accountName} time={t("now")} />
          <ClampedText copy={copy} language={language} />
          <div className="border-y">{graphic}</div>
          {controls}
          {cta && <div className="flex px-3">{cta}</div>}
          <Actions
            className="justify-around border-t px-3 pt-3"
            items={[
              { icon: ThumbsUpIcon, label: t("actions.like") },
              { icon: MessageSquareIcon, label: t("actions.comment") },
              { icon: Repeat2Icon, label: t("actions.repost") },
              { icon: SendIcon, label: t("actions.send") },
            ]}
          />
        </>
      )}

      {channel === "instagram" && (
        <>
          <Header name={accountName} />
          <div className="border-y">{graphic}</div>
          {controls}
          <Actions
            className="gap-4 px-3"
            items={[{ icon: HeartIcon }, { icon: MessageCircleIcon }, { icon: SendIcon }, { icon: BookmarkIcon, end: true }]}
          />
          <div className="flex flex-col gap-2 px-3">
            <div>
              <span className="font-semibold">{accountName}</span>{" "}
              <div lang={language} className="inline">
                <CopyText text={copy.caption} className="inline" />
              </div>
            </div>
            {copy.hashtags.length > 0 && (
              <p lang={language} className="text-primary">
                {hashtags(copy.hashtags)}
              </p>
            )}
            {copy.link && (
              // Instagram does not link captions, so the link is plain, muted text.
              <div className="flex flex-col gap-1 text-muted-foreground">
                <CopyText text={copy.link} className="[overflow-wrap:anywhere]" />
                <p className="text-xs">{post("linkNotClickable")}</p>
              </div>
            )}
          </div>
        </>
      )}

      {channel === "facebook" && (
        <>
          <Header name={accountName} time={t("now")} />
          <PostText copy={copy} language={language} withLink={false} className="px-3" />
          {/* The link preview hangs off the graphic, as one unit. */}
          <div className="border-y">
            {graphic}
            {(copy.link || cta) && (
              <div className="flex items-center gap-3 border-t bg-muted/50 px-3 py-2" data-testid="link-preview">
                {copy.link && <LinkPreview link={copy.link} />}
                {cta && <div className="ms-auto">{cta}</div>}
              </div>
            )}
          </div>
          {controls}
          <Actions
            className="justify-around border-t px-3 pt-3"
            items={[
              { icon: ThumbsUpIcon, label: t("actions.like") },
              { icon: MessageCircleIcon, label: t("actions.comment") },
              { icon: ForwardIcon, label: t("actions.share") },
            ]}
          />
        </>
      )}
    </div>
  );
}

/** A frame-shaped placeholder while the post or its graphic loads. */
export function FrameSkeleton({ channel }: { channel: Channel }) {
  const t = useTranslations("frames");
  const channels = useTranslations("campaigns.channels");
  // Still: a pulse is not among the documented motion tokens.
  const block = "bg-muted";
  const avatar = <div className={cn(block, "size-9 shrink-0 rounded-full")} />;
  const name = <div className={cn(block, "h-3 w-28 rounded-md")} />;
  const lines = (
    <div className="flex flex-col gap-2">
      <div className={cn(block, "h-3 w-full rounded-md")} />
      <div className={cn(block, "h-3 w-4/5 rounded-md")} />
      <div className={cn(block, "h-3 w-3/5 rounded-md")} />
    </div>
  );
  const picture = <div className={cn(block, "aspect-square w-full")} />;

  return (
    <div role="status" className={shell} data-testid="frame-skeleton" data-channel={channel}>
      <span className="sr-only">{t("loading", { channel: channels(channel) })}</span>
      {channel === "bluesky" ? (
        <div className="flex gap-3 px-3">
          {avatar}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            {name}
            {lines}
            <div className={cn(block, "aspect-square w-full rounded-lg")} />
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 px-3">
            {avatar}
            {name}
          </div>
          {channel === "instagram" ? (
            <>
              {picture}
              <div className="px-3">{lines}</div>
            </>
          ) : (
            <>
              <div className="px-3">{lines}</div>
              {picture}
            </>
          )}
        </>
      )}
    </div>
  );
}

function hashtags(tags: string[]): string {
  return tags.map((tag) => `#${tag}`).join(" ");
}

/** The poster's initial in a circle; the name beside it says who it is. */
function Avatar({ name }: { name: string }) {
  return (
    <span
      aria-hidden
      className="grid size-9 shrink-0 place-items-center rounded-full bg-muted font-semibold text-muted-foreground"
    >
      {Array.from(name.trim())[0]?.toLocaleUpperCase() ?? ""}
    </span>
  );
}

function Name({ name, time }: { name: string; time?: string }) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className="truncate font-semibold" title={name}>
        {name}
      </span>
      {time && <span className="text-xs text-muted-foreground">{time}</span>}
    </div>
  );
}

function Header({ name, time }: { name: string; time?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2 px-3">
      <Avatar name={name} />
      <Name name={name} time={time} />
    </div>
  );
}

/** Caption, hashtags and (where the channel links it) the link, as one block of text. */
function PostText({
  copy,
  language,
  withLink = true,
  className,
}: {
  copy: FrameCopy;
  language: string;
  withLink?: boolean;
  className?: string;
}) {
  return (
    <div lang={language} className={cn("flex flex-col gap-2", className)}>
      <CopyText text={copy.caption} />
      {copy.hashtags.length > 0 && <p className="text-primary">{hashtags(copy.hashtags)}</p>}
      {withLink && copy.link && <CopyText text={copy.link} className="text-primary [overflow-wrap:anywhere]" />}
    </div>
  );
}

/**
 * LinkedIn's text above the graphic: three lines, then "see more". Screen
 * readers get the whole text either way; the clamp is only visual.
 */
function ClampedText({ copy, language }: { copy: FrameCopy; language: string }) {
  const t = useTranslations("frames");
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const text = [copy.caption, ...copy.hashtags, copy.link ?? ""].join("\n");

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    // A clamped box keeps its height when the copy grows, so its paragraphs
    // are watched too; observing also measures once straight away.
    const observer = new ResizeObserver(() => setOverflows(element.scrollHeight > element.clientHeight + 1));
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  }, [text, expanded]);

  return (
    <div className="flex flex-col items-start gap-1 px-3">
      <div
        id={`${id}-text`}
        ref={box}
        lang={language}
        className={cn("space-y-2 self-stretch", !expanded && "line-clamp-3")}
      >
        <CopyText text={copy.caption} />
        {copy.hashtags.length > 0 && <p className="text-primary">{hashtags(copy.hashtags)}</p>}
        {copy.link && <CopyText text={copy.link} className="text-primary [overflow-wrap:anywhere]" />}
      </div>
      {(overflows || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={`${id}-text`}
          onClick={() => setExpanded(!expanded)}
          className="rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          data-testid="frame-see-more"
        >
          {expanded ? t("seeLess") : t("seeMore")}
        </button>
      )}
    </div>
  );
}

/** Facebook's strip under the graphic: the site's host, then the address. */
function LinkPreview({ link }: { link: string }) {
  let host: string | null = null;
  try {
    // The parsed host is in punycode, so a look-alike domain shows what it really is.
    host = new URL(link).host;
  } catch {
    // A placeholder or a partial address has no host; the address alone shows.
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col text-muted-foreground" title={link}>
      {host && <span className="truncate text-xs uppercase">{host}</span>}
      {/* CopyText's parts keep line breaks; here the address stays on one line and truncates. */}
      <CopyText text={link} className="truncate *:whitespace-nowrap" />
    </div>
  );
}

/** The channel's reaction buttons, drawn only to complete the picture. */
function Actions({
  items,
  className,
}: {
  items: { icon: LucideIcon; label?: string; end?: boolean }[];
  className?: string;
}) {
  return (
    <div aria-hidden className={cn("flex items-center text-muted-foreground", className)}>
      {items.map(({ icon: Icon, label, end }, index) => (
        <span key={index} className={cn("inline-flex items-center gap-1.5 text-xs font-medium", end && "ms-auto")}>
          <Icon className="size-4 shrink-0" />
          {/* Labels only where they fit; at 320 px the icons stand alone. */}
          {label && <span className="hidden @xs:inline">{label}</span>}
        </span>
      ))}
    </div>
  );
}

/** Previous and next, a dot per slide and where you are; nothing for a single image. */
function SlideControls({
  count,
  slide,
  onSlide,
  className,
}: {
  count: number;
  slide: number;
  onSlide: (index: number) => void;
  className?: string;
}) {
  const t = useTranslations("frames");
  if (count <= 1) return null;
  const current = Math.min(Math.max(slide, 0), count - 1);
  // Focusable while disabled, so pressing Next on the last slide keeps focus there.
  const arrow = "shrink-0 aria-disabled:opacity-50";

  return (
    <div role="group" aria-label={t("slides")} className={cn("flex items-center gap-1", className)} data-testid="slide-controls">
      <Button
        variant="ghost"
        size="icon-sm"
        className={arrow}
        aria-label={t("previousSlide")}
        disabled={current === 0}
        focusableWhenDisabled
        onClick={() => onSlide(current - 1)}
      >
        <ChevronLeftIcon aria-hidden />
      </Button>
      <div className="flex min-w-0 flex-1 flex-col items-center">
        <div className="flex flex-wrap justify-center">
          {Array.from({ length: count }, (_, index) => (
            <button
              key={index}
              type="button"
              aria-label={t("goToSlide", { number: index + 1 })}
              aria-current={index === current ? "true" : undefined}
              onClick={() => onSlide(index)}
              className="grid size-6 place-items-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span
                className={cn("size-1.5 rounded-full", index === current ? "bg-foreground" : "bg-muted-foreground/40")}
              />
            </button>
          ))}
        </div>
        <p role="status" className="text-xs text-muted-foreground tabular-nums">
          {t("slideStatus", { current: current + 1, total: count })}
        </p>
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        className={arrow}
        aria-label={t("nextSlide")}
        disabled={current === count - 1}
        focusableWhenDisabled
        onClick={() => onSlide(current + 1)}
      >
        <ChevronRightIcon aria-hidden />
      </Button>
    </div>
  );
}
