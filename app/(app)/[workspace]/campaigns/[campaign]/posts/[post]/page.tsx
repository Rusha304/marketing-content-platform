import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { FlagItem, ResolvedFlag, ReviewNote } from "@/components/campaigns/post-card";
import { AutoRefresh } from "@/components/library/auto-refresh";
import { Comments } from "@/components/review/comments";
import { ExportProvider } from "@/components/review/export-images";
import { ExportPack } from "@/components/review/export-pack";
import { PublishPanel } from "@/components/review/publish-panel";
import { PostPreview } from "@/components/review/post-preview";
import { PostContentType } from "@/components/insights/post-content-type";
import { ReviewPanel } from "@/components/review/review-panel";
import { requireUser } from "@/lib/auth/session";
import { defaultCurrencyFor } from "@/lib/campaigns/format";
import { composeText } from "@/lib/channels/limits";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import { frameKinds } from "@/lib/design/compose";
import { env } from "@/lib/env";
import { postPublishing } from "@/lib/publishing/queries";
import { approvalRequirements, postReview } from "@/lib/review/queries";
import { getWorkspace } from "@/lib/workspaces/queries";
import { cn } from "cn";

/** Something is publishing, or due within two minutes: the page follows along until it is done. */
function publishingSoon(schedules: { status: string; scheduledAt: string }[]) {
  const soon = Date.now() + 120_000;
  return schedules.some((item) => item.status === "publishing" || (item.status === "scheduled" && new Date(item.scheduledAt).getTime() < soon));
}

export default async function PostReviewPage({ params }: PageProps<"/[workspace]/campaigns/[campaign]/posts/[post]">) {
  const { workspace: workspaceId, campaign: campaignId, post: postId } = await params;
  const user = await requireUser(`/${workspaceId}/campaigns/${campaignId}/posts/${postId}`);
  const workspace = await getWorkspace(workspaceId);
  const review = await postReview(workspace.id, campaignId, postId);
  const [t, campaigns, locale, format] = await Promise.all([getTranslations("review"), getTranslations("campaigns"), getLocale(), getFormatter()]);
  const { post, campaign, design } = review;
  const [publishing, approval] = await Promise.all([
    postPublishing(workspace.id, post.id, post.channel, post.approved_version_id),
    approvalRequirements(post.id),
  ]);

  const names = new Intl.DisplayNames([locale], { type: "language" });
  const languageName = (tag: string) => {
    try {
      return names.of(tag) ?? tag;
    } catch {
      return tag;
    }
  };
  const editsCopy = workspace.role !== "reviewer";
  const unlocked = post.status === "draft" || post.status === "changes_requested";
  const open = review.flags.filter((flag) => flag.status === "open");
  const closed = review.flags.filter((flag) => flag.status === "resolved");
  const approved = post.approved_version_id ? (review.versions.find((version) => version.id === post.approved_version_id) ?? null) : null;
  const slides = frameKinds(design.design.doc, {
    post: design.post.copy,
    badge: design.post.badge,
    brand: { colors: design.look.colors, fonts: design.look.fonts, hasLogo: Boolean(design.look.logoUrl), logoTone: design.look.logoTone ?? null },
    placeholder: (field) => field,
  }).length;
  const publishRatio = CHANNEL_IMAGES[post.channel].ratios[0] ?? "1:1";
  const imagesReady = publishing.images.filter((image) => image.ratio === publishRatio).length >= slides;
  const publishedOrPending = ["approved", "scheduled", "publishing", "published", "failed"].includes(post.status);
  const dueSoon = publishingSoon(publishing.schedules);
  const languages = [...new Set(review.siblings.map((sibling) => sibling.language))];
  const sameLanguage = review.siblings.filter((sibling) => sibling.language === post.language);
  const href = (id: string) => `/${workspace.id}/campaigns/${campaign.id}/posts/${id}`;
  const slidesOf = (value: unknown) =>
    (Array.isArray(value) ? value : []).flatMap((slide) =>
      slide && typeof slide === "object" && !Array.isArray(slide)
        ? [{ headline: typeof slide.headline === "string" ? slide.headline : undefined, body: typeof slide.body === "string" ? slide.body : undefined }]
        : [],
    );

  return (
    <>
      <Link href={`/${workspace.id}/campaigns/${campaign.id}`} className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeftIcon aria-hidden className="size-4" />
        {t("back")}
      </Link>
      {/* While the copy is checked or rewritten, the page follows along. */}
      <AutoRefresh active={post.checked_at === null || post.busy || dueSoon} />
      <header className="flex flex-col gap-3">
        <h1 className="text-2xl font-medium tracking-tight [overflow-wrap:anywhere]">
          {campaigns(`channels.${post.channel}`)} · {languageName(post.language)}
        </h1>
        <p className="text-sm text-muted-foreground">{campaign.name}</p>
        <PostContentType
          workspace={workspace.id}
          campaign={campaign.id}
          post={post.id}
          type={post.content_type}
          source={post.content_type_source}
          canEdit={editsCopy}
        />
        <nav aria-label={t("languages")} className="flex flex-wrap gap-1">
          {languages.map((language) => {
            const target = review.siblings.find((sibling) => sibling.language === language && sibling.channel === post.channel) ??
              review.siblings.find((sibling) => sibling.language === language);
            return target ? (
              <Link
                key={language}
                href={href(target.id)}
                aria-current={language === post.language ? "page" : undefined}
                className={cn("rounded-md px-2.5 py-1 text-sm", language === post.language ? "bg-secondary font-medium" : "text-muted-foreground hover:text-foreground")}
              >
                {languageName(language)}
              </Link>
            ) : null;
          })}
        </nav>
        <nav aria-label={t("channels")} className="flex flex-wrap gap-1">
          {sameLanguage.map((sibling) => (
            <Link
              key={sibling.id}
              href={href(sibling.id)}
              aria-current={sibling.id === post.id ? "page" : undefined}
              className={cn("rounded-md px-2.5 py-1 text-sm", sibling.id === post.id ? "bg-secondary font-medium" : "text-muted-foreground hover:text-foreground")}
            >
              {campaigns(`channels.${sibling.channel}`)} <span className="text-xs text-muted-foreground">· {t(`status.${sibling.status}`)}</span>
            </Link>
          ))}
        </nav>
      </header>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-label={t("preview")}>
          <PostPreview
            workspace={workspace.id}
            campaign={campaign.id}
            accountName={review.accountName}
            post={design.post}
            design={design.design}
            photoUrls={design.images}
            look={design.look}
            copy={{ headline: post.headline, caption: post.caption, cta: post.cta, link: post.link, hashtags: post.hashtags, slides: slidesOf(post.slides) }}
            editable={editsCopy && unlocked && !post.busy}
            lockedHelp={editsCopy && !unlocked ? t("copy.lockedHelp") : null}
          />
        </section>

        <aside className="flex flex-col gap-6">
          <ExportProvider workspace={workspace.id} publicKey={env().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}>
            <ReviewPanel
              workspace={workspace.id}
              campaign={campaign.id}
              post={{ id: post.id, status: post.status, busy: post.busy, checked: post.checked_at !== null, submittedBy: post.submitted_by }}
              viewer={{ id: user.id, role: workspace.role }}
              memberCount={review.memberCount}
              openFlags={open.length}
              submitterEmail={review.submitterEmail}
              approvedVersion={approved ? { id: approved.id, version: approved.version, rendered: approved.rendered } : null}
              imagesNeeded={slides * CHANNEL_IMAGES[post.channel].ratios.length}
              approval={approval}
            />

            <PublishPanel
              workspace={workspace.id}
              campaign={campaign.id}
              post={post.id}
              channel={post.channel}
              approved={publishedOrPending && post.approved_version_id !== null}
              version={post.approved_version_id}
              imagesReady={imagesReady}
              imagesComplete={approved !== null && approved.rendered >= slides * CHANNEL_IMAGES[post.channel].ratios.length}
              accounts={publishing.accounts}
              schedules={publishing.schedules}
              canPublish={workspace.role !== "reviewer"}
              isOwner={workspace.role === "owner"}
              timeZone={workspace.timezone}
            />
          </ExportProvider>

          <ExportPack
            text={composeText({ caption: post.caption, hashtags: post.hashtags, link: post.link })}
            images={publishedOrPending ? publishing.images : []}
            stem={`${post.channel}-${post.language}`}
          />

          <ReviewNote review={post.review} state={post.review_state} altText={post.alt_text} language={post.language} />
          <section aria-labelledby="flags-title" className="flex flex-col gap-2">
            <h2 id="flags-title" className="text-sm font-medium">
              {t("flags.title")}
            </h2>
            {open.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("flags.none")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {open.map((flag) => (
                  <FlagItem
                    key={flag.id}
                    workspace={workspace.id}
                    campaign={campaign.id}
                    flag={flag}
                    canEdit={editsCopy && unlocked}
                    defaultCurrency={defaultCurrencyFor(post.language)}
                  />
                ))}
              </ul>
            )}
            {closed.length > 0 && (
              <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                {closed.map((flag) => (
                  <li key={flag.id}>
                    <ResolvedFlag flag={flag} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <Comments
            workspace={workspace.id}
            campaign={campaign.id}
            post={post.id}
            comments={review.comments}
            viewer={{ id: user.id, role: workspace.role }}
            timeZone={workspace.timezone}
          />

          <section aria-labelledby="versions-title" className="flex flex-col gap-2">
            <h2 id="versions-title" className="text-sm font-medium">
              {t("versions.title")}
            </h2>
            {review.versions.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("versions.empty")}</p>
            ) : (
              <ol className="flex flex-col divide-y rounded-md border text-sm" data-testid="versions">
                {review.versions.map((version) => (
                  <li key={version.id} className="flex flex-col gap-0.5 px-3 py-2">
                    <span className="font-medium tabular-nums">{t("versions.item", { version: version.version })}</span>
                    <span className="text-xs text-muted-foreground">
                      {t("versions.approvedBy", {
                        person: version.approverEmail ?? t("comments.someone"),
                        date: format.dateTime(new Date(version.createdAt), { dateStyle: "medium", timeStyle: "short", timeZone: workspace.timezone }),
                      })}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">{t("versions.fingerprint", { hash: version.contentHash.slice(0, 12) })}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{t("versions.images", { done: version.rendered })}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}
