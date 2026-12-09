import type { Database } from "@/lib/db/types";
import { classifyContent, syncAccountMedia, syncMetrics } from "@/lib/jobs/handlers/analytics";
import { crosscheckFacts } from "@/lib/jobs/handlers/crosscheck";
import { ingestEmbed } from "@/lib/jobs/handlers/embed";
import { ingestExtract } from "@/lib/jobs/handlers/extract";
import { ingestFacts } from "@/lib/jobs/handlers/facts";
import { emailSecurityAlerts } from "@/lib/jobs/handlers/alerts";
import { checkIdpSession } from "@/lib/jobs/handlers/idp";
import { publishPost, refreshToken } from "@/lib/jobs/handlers/publish";
import { computeRecommendations } from "@/lib/jobs/handlers/recommendations";
import { ingestStyle } from "@/lib/jobs/handlers/style";
import { checkCopyJob, checkPost, generateCampaign, rewritePostJob, transcreateCampaignJob, verifyClaimsJob } from "@/lib/jobs/handlers/campaign";
import { analyzeBrandJob, generateBackgroundsJob, suggestCampaignJob } from "@/lib/jobs/handlers/brand";
import { drawPostJob } from "@/lib/jobs/handlers/draw";
import { adjustCampaignLookJob, designPostJob, polishPostJob, reviewPostJob } from "@/lib/jobs/handlers/pipeline";
import type { JobContext } from "@/lib/jobs/runner";

type JobType = Database["public"]["Enums"]["job_type"];
export type JobHandler = (context: JobContext) => Promise<void>;

export const handlers: Record<JobType, JobHandler> = {
  ingest_extract: ingestExtract,
  ingest_embed: ingestEmbed,
  ingest_facts: ingestFacts,
  ingest_style: ingestStyle,
  generate_campaign: generateCampaign,
  transcreate_campaign: transcreateCampaignJob,
  check_post: checkPost,
  rewrite_post: rewritePostJob,
  verify_claims: verifyClaimsJob,
  check_copy: checkCopyJob,
  publish_post: publishPost,
  refresh_token: refreshToken,
  check_idp_session: checkIdpSession,
  email_security_alerts: emailSecurityAlerts,
  crosscheck_facts: crosscheckFacts,
  sync_account_media: syncAccountMedia,
  sync_metrics: syncMetrics,
  classify_content: classifyContent,
  compute_recommendations: computeRecommendations,
  design_post: designPostJob,
  review_post: reviewPostJob,
  polish_post: polishPostJob,
  analyze_brand: analyzeBrandJob,
  generate_backgrounds: generateBackgroundsJob,
  suggest_campaign: suggestCampaignJob,
  adjust_campaign_look: adjustCampaignLookJob,
  draw_post: drawPostJob,
};
