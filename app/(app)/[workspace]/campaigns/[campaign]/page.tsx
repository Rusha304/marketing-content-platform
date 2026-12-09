import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { RetryCampaign, StopUsingFact, WriteAgain } from "@/components/campaigns/campaign-actions";
import { CampaignProgress } from "@/components/campaigns/campaign-progress";
import { LiveCampaign } from "@/components/campaigns/live-campaign";
import { PreviewDrafter } from "@/components/campaigns/preview-drafter";
import { CampaignStatus } from "@/components/campaigns/campaign-status";
import { CampaignViews } from "@/components/campaigns/campaign-views";
import { PostCard } from "@/components/campaigns/post-card";
import { WrittenReview } from "@/components/campaigns/written-review";
import { MissingDetails } from "@/components/campaigns/missing-details";
import { PostGraphic } from "@/components/design/post-graphic";
import { ContentTypeBadge } from "@/components/insights/content-type-badge";
import { AutoRefresh } from "@/components/library/auto-refresh";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { defaultCurrencyFor } from "@/lib/campaigns/format";
import { pulseSignature } from "@/lib/campaigns/pulse";
import { generationQuota, getCampaign } from "@/lib/campaigns/queries";
import { campaignDesigns } from "@/lib/design/queries";
import { env } from "@/lib/env";
import { isStage, stepsFor, type PendingPost, type Stage } from "@/lib/campaigns/stages";
import { getWorkspace } from "@/lib/workspaces/queries";

/** A post is shown once the AI review is through with it, or once it has gone past a draft. */
const visible = (post: { review_state: string; status: string }) =>
  post.review_state === "passed" || post.review_state === "attention" || post.status !== "draft";

interface BriefContent {
  audience?: string;
  objective?: string;
  mainMessage?: string;
  callToAction?: string;
  sourcesUsed?: string[];
}

export default async function CampaignPage({ params }: PageProps<"/[workspace]/campaigns/[campaign]">) {
  const { workspace: workspaceId, campaign: campaignId } = await params;
  const workspace = await getWorkspace(workspaceId);
  const [{ campaign, brief, posts, flags, sources, confirmedFacts }, quota, t, locale, designs] = await Promise.all([
    getCampaign(workspace.id, campaignId),
    generationQuota(workspace.id),
    getTranslations("campaigns"),
    getLocale(),
    campaignDesigns(workspace.id, campaignId),
  ]);
  const types = await getTranslations("contentTypes");
  const designByPost = new Map(designs.entries.map((entry) => [entry.post.id, entry]));
  const canEdit = workspace.role !== "reviewer";
  const names = new Intl.DisplayNames([locale], { type: "language" });
  const languageName = (tag: string) => {
    try {
      return names.of(tag) ?? tag;
    } catch {
      return tag;
    }
  };
  const content = (brief?.content ?? {}) as BriefContent;
  const sourceTitle = new Map(sources.map((source) => [source.id, source.title || source.url || source.id]));
  const shownPosts = posts.filter(visible);
  const stageNow = isStage(campaign.stage) ? campaign.stage : null;
  // Written posts waiting for a person to read them before they are designed.
  const waitingForYou = campaign.status === "generating" && stageNow === "written";
  const writtenPosts = waitingForYou ? posts.filter((post) => post.review_state === "written") : [];
  const inPipeline = posts.filter((post) => !visible(post));
  const working =
    campaign.status === "generating" ||
    inPipeline.length > 0 ||
    posts.some((post) => (post.busy && !post.waiting_for_model) || !post.checked_at);
  const total = campaign.languages.length * campaign.channels.length;
  const stage: Stage = isStage(campaign.stage)
    ? campaign.stage
    : campaign.status === "generating"
        ? "writing"
        : "ready";
  // Posts not written yet show as placeholders too, so the count is right from the start.
  const unwritten = campaign.languages.flatMap((language) =>
    campaign.channels
      .filter((channel) => !posts.some((post) => post.language === language && post.channel === channel))
      .map((channel): PendingPost => ({ id: `${language}:${channel}`, label: `${t(`channels.${channel}`)} · ${languageName(language)}`, state: "writing" })),
  );
  const pending: PendingPost[] = [
    ...inPipeline.map((post): PendingPost => ({
      id: post.id,
      label: `${t(`channels.${post.channel}`)} · ${languageName(post.language)}`,
      state: post.review_state as PendingPost["state"],
      // A written post that is checked shows its own first words in its place.
      ...(post.review_state === "written" && post.checked_at && post.statements_checked_at && !post.busy
        ? { preview: { headline: post.headline, line: post.caption.split("\n").find((line) => line.trim()) ?? "" } }
        : {}),
    })),
    ...(campaign.status === "generating" ? unwritten : []),
  ];
  const rounds = new Map(posts.map((post) => [post.id, post.review_round]));
  const toDraw = designs.entries
    .filter((entry) => entry.post.reviewState === "awaiting_preview")
    .map((entry) => ({ ...entry, round: rounds.get(entry.post.id) ?? 0 }));
  const showProgress = (campaign.status === "generating" || inPipeline.length > 0) && campaign.status !== "failed";
  // Waiting for AI quota can take minutes; look less often then.
  const waiting = campaign.status === "needs_model" || posts.some((post) => post.waiting_for_model);
  const defaultCurrency = defaultCurrencyFor(campaign.languages[0]);
  // What to do next once the posts are written: publish the approved ones, or how to get one approved.
  const approvedPosts = posts.filter((post) => post.status === "approved");
  const underway = posts.some((post) => ["scheduled", "publishing", "published", "failed"].includes(post.status));
  const showNext = campaign.status === "ready" && canEdit && posts.length > 0;
  // Every post is replaced, so writing again is offered only while every post is still a draft.
  const canWriteAgain = showNext && posts.every((post) => !post.busy && post.status === "draft");
  // A detail the files do not give is asked for once: supplying it fills every post that needs it.
  const missingDetails = [
    ...new Map(
      flags
        .filter((flag) => flag.status === "open" && flag.kind === "missing_fact" && posts.some((post) => post.id === flag.post_variant_id && (visible(post) || post.review_state === "written")))
        .map((flag) => [flag.field, flag] as const)
        .reverse(),
    ).values(),
  ].reverse();
  const confirmedSince = flags.some(
    (flag) => flag.status === "open" && (flag.detail as { reason?: string } | null)?.reason === "confirmed_since",
  );

  return (
    <>
      <Link
        href={`/${workspace.id}/campaigns`}
        className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        {t("page.back")}
      </Link>
      <LiveCampaign
        workspace={workspace.id}
        campaign={campaign.id}
        active={working && !waiting}
        // What this render shows, so a change made since the database was read refreshes the page too.
        signature={pulseSignature(campaign, posts)}
      />
      <AutoRefresh active={waiting} everyMs={30_000} />
      {toDraw.length > 0 && (
        <PreviewDrafter
          workspace={workspace.id}
          entries={toDraw}
          photoUrls={designs.images}
          look={designs.look}
          publicKey={env().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}
        />
      )}

      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-start gap-3">
          <h1 className="min-w-0 flex-1 text-2xl font-medium tracking-tight [overflow-wrap:anywhere]">{campaign.name}</h1>
          <CampaignStatus status={campaign.status} stage={campaign.stage} />
        </div>
        <p className="text-sm text-muted-foreground">
          {campaign.languages.map(languageName).join(", ")} · {campaign.channels.map((channel) => t(`channels.${channel}`)).join(", ")}
        </p>
        {(campaign.content_type || campaign.tone) && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground" data-testid="campaign-content-type">
            {campaign.content_type && <ContentTypeBadge type={campaign.content_type} label={types(`types.${campaign.content_type}`)} className="text-foreground" />}
            {campaign.content_type && campaign.tone && <span aria-hidden>·</span>}
            {campaign.tone && <span>{types("toneValue", { tone: types(`tones.${campaign.tone}`) })}</span>}
          </p>
        )}
        <p className="text-sm text-muted-foreground tabular-nums" data-testid="quota">
          {t("quota", { left: quota.left, limit: quota.limit })}
        </p>
      </header>
      {campaign.languages.length > 1 && <CampaignViews workspace={workspace.id} campaign={campaign.id} current="posts" />}

      {showProgress && (
        <CampaignProgress
          stage={stage}
          total={total}
          shown={shownPosts.length}
          pending={pending}
          needsPage={inPipeline.some((post) => post.review_state === "awaiting_preview")}
          steps={stepsFor(campaign.pause_after_writing)}
          action={
            waitingForYou ? (
              <WrittenReview
                workspace={workspace.id}
                campaign={campaign.id}
                canEdit={canEdit}
                stillChecking={writtenPosts.filter((post) => !post.checked_at || !post.statements_checked_at || post.busy).length}
                details={
                  missingDetails.length ? (
                    <MissingDetails workspace={workspace.id} campaign={campaign.id} flags={missingDetails} canEdit={canEdit} defaultCurrency={defaultCurrency} compact />
                  ) : null
                }
                tabs={writtenPosts.map((post) => ({
                  id: post.id,
                  label: `${t(`channels.${post.channel}`)} · ${languageName(post.language)}`,
                  content: (
                    <PostCard
                      workspace={workspace.id}
                      campaign={campaign.id}
                      post={post}
                      flags={flags.filter((flag) => flag.post_variant_id === post.id)}
                      canEdit={canEdit}
                      timeZone={workspace.timezone}
                      defaultCurrency={defaultCurrency}
                      written
                      bare
                    />
                  ),
                }))}
              />
            ) : undefined
          }
        />
      )}
      {campaign.status === "needs_model" && (
        <Alert>
          <AlertDescription className="flex flex-wrap items-center gap-3">
            {t("page.waiting")}
            {canEdit && <RetryCampaign workspace={workspace.id} campaign={campaign.id} restart={false} />}
          </AlertDescription>
        </Alert>
      )}
      {campaign.status === "failed" && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            {t("page.failed")}
            {canEdit && <RetryCampaign workspace={workspace.id} campaign={campaign.id} restart={posts.length > 0} />}
          </AlertDescription>
        </Alert>
      )}

      {canWriteAgain && <WriteAgain workspace={workspace.id} campaign={campaign.id} emphasis={confirmedSince} />}

      {showNext && approvedPosts.length > 0 && (
        <section aria-labelledby="publish-next-title" className="flex flex-col gap-2 rounded-lg border p-4" data-testid="ready-to-publish">
          <h2 id="publish-next-title" className="text-sm font-medium">
            {t("page.next.title", { count: approvedPosts.length })}
          </h2>
          <p className="text-sm text-muted-foreground">{t("page.next.help")}</p>
          <ul className="flex flex-wrap gap-2">
            {approvedPosts.map((post) => (
              <li key={post.id}>
                <Link
                  href={`/${workspace.id}/campaigns/${campaign.id}/posts/${post.id}#publishing`}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  {t(`channels.${post.channel}`)} · {languageName(post.language)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {showNext && approvedPosts.length === 0 && !underway && (
        <p className="text-sm text-muted-foreground" data-testid="how-to-publish">
          {t("page.next.howTo")}
        </p>
      )}

      {brief && (
        <section aria-labelledby="brief-title" className="flex flex-col gap-3 rounded-lg border p-4">
          <h2 id="brief-title" className="text-lg font-medium">
            {t("page.brief")}
          </h2>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
            {(["audience", "objective", "mainMessage", "callToAction"] as const).map((key) =>
              content[key] ? (
                <div key={key} className="contents">
                  <dt className="text-muted-foreground">{t(`page.briefFields.${key}`)}</dt>
                  <dd>{content[key]}</dd>
                </div>
              ) : null,
            )}
            {content.sourcesUsed && content.sourcesUsed.length > 0 && (
              <div className="contents">
                <dt className="text-muted-foreground">{t("page.briefFields.sourcesUsed")}</dt>
                <dd className="flex flex-wrap gap-x-3">
                  {content.sourcesUsed.map((id) => (
                    <Link key={id} href={`/${workspace.id}/library/${id}`} className="underline-offset-4 hover:underline">
                      {sourceTitle.get(id) ?? id}
                    </Link>
                  ))}
                </dd>
              </div>
            )}
          </dl>
        </section>
      )}

      {confirmedFacts.length > 0 && (
        <section aria-labelledby="confirmed-title" className="flex flex-col gap-2">
          <div className="flex flex-col gap-0.5">
            <h2 id="confirmed-title" className="text-sm font-medium">
              {t("page.confirmedFacts")}
            </h2>
            <p className="text-xs text-muted-foreground">{t("page.confirmedHelp")}</p>
          </div>
          <ul className="flex flex-col divide-y rounded-md border text-sm" data-testid="confirmed-facts">
            {confirmedFacts.map((fact) => (
              <li key={fact.id} className="flex items-center gap-3 px-3 py-2" data-status={fact.status}>
                <span className="min-w-0 flex-1">
                  <span className="text-muted-foreground">{t(`flags.fields.${fact.attribute === "other" ? "terms" : fact.attribute}`)}: </span>
                  {fact.value_text}
                </span>
                {fact.status === "rejected" ? (
                  <span className="text-xs text-muted-foreground">{t("page.stopped")}</span>
                ) : (
                  canEdit && <StopUsingFact workspace={workspace.id} campaign={campaign.id} fact={fact.id} />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {shownPosts.length > 0 && (
        <MissingDetails
          workspace={workspace.id}
          campaign={campaign.id}
          flags={missingDetails}
          canEdit={canEdit}
          canWriteAgain={canWriteAgain}
          defaultCurrency={defaultCurrency}
        />
      )}

      {campaign.languages.map((language) => {
        const languagePosts = shownPosts.filter((post) => post.language === language);
        if (languagePosts.length === 0) return null;
        return (
          <section key={language} aria-labelledby={`posts-${language}`} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline gap-3">
              <h2 id={`posts-${language}`} className="text-lg font-medium">
                {languageName(language)}
              </h2>
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              {languagePosts.map((post) => (
                <div key={post.id} className="animate-post-arrive motion-reduce:animate-none">
                <PostCard
                  workspace={workspace.id}
                  campaign={campaign.id}
                  post={post}
                  flags={flags.filter((flag) => flag.post_variant_id === post.id)}
                  canEdit={canEdit}
                  canWriteAgain={canWriteAgain}
                  timeZone={workspace.timezone}
                  defaultCurrency={defaultCurrency}
                  graphic={
                    designByPost.has(post.id) ? (
                      <PostGraphic
                        workspace={workspace.id}
                        campaign={campaign.id}
                        post={designByPost.get(post.id)!.post}
                        design={designByPost.get(post.id)!.design}
                        photoUrls={designs.images}
                        look={designs.look}
                        canEdit={canEdit}
                      />
                    ) : null
                  }
                />
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}
