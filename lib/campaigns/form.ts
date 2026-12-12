import { z } from "zod";
import { CONTENT_TYPES, TONES } from "@/lib/analytics/taxonomy";
import { FACT_ATTRIBUTES } from "@/lib/ai/schemas";
import { CAMPAIGN_TEXT_LIMITS, CHANNELS, DESIRED_ACTIONS, MAX_CAMPAIGN_FILES, OBJECTIVES, type CampaignTextField } from "@/lib/campaigns/model";
import { fieldError, formText, optionalFormText, type FieldProblem } from "@/lib/forms/text";
import { workspaceIdSchema } from "@/lib/validation";

const campaignForm = z.object({
  workspace: workspaceIdSchema,
  name: formText().min(1).max(CAMPAIGN_TEXT_LIMITS.name.max),
  audience: formText().min(1).max(CAMPAIGN_TEXT_LIMITS.audience.max),
  objective: z.enum(OBJECTIVES),
  objectiveDetails: optionalFormText(CAMPAIGN_TEXT_LIMITS.objectiveDetails.max),
  channels: z.array(z.enum(CHANNELS)).min(1).max(CHANNELS.length),
  desiredAction: z.enum(DESIRED_ACTIONS),
  targetUrl: z
    .union([z.url({ protocol: /^https?$/ }).max(CAMPAIGN_TEXT_LIMITS.targetUrl.max), z.literal("")])
    .transform((value) => value || null),
  keyMessage: optionalFormText(CAMPAIGN_TEXT_LIMITS.keyMessage.max),
  // The campaign's own files, dropped in the form; it always uses the business files too.
  campaignFiles: z.array(z.uuid()).max(MAX_CAMPAIGN_FILES),
  // The offer as typed ("20% off lattes, Dec 1–14"), kept as this campaign's own confirmed detail.
  offer: optionalFormText(CAMPAIGN_TEXT_LIMITS.offer.max),
  contentType: z.union([z.enum(CONTENT_TYPES), z.literal("")]).transform((value) => value || null),
  tone: z.union([z.enum(TONES), z.literal("")]).transform((value) => value || null),
  recommendation: z.union([z.uuid(), z.literal("")]).transform((value) => value || null),
  // Facts and kinds of fact the owner chose to leave out of the posts.
  excludedFacts: z.array(z.uuid()).max(500),
  excludedAttributes: z.array(z.enum(FACT_ATTRIBUTES)).max(FACT_ATTRIBUTES.length),
});

export type CampaignFormData = z.output<typeof campaignForm>;

export type CampaignFormFailure =
  | { error: "tooManySources" }
  | { error: "channels" }
  | { error: "field"; field: CampaignTextField; problem: FieldProblem; max?: number; length?: number }
  | { error: "invalid" };

/** The new-campaign form's fields, checked as they will be saved; a failure names the field when it can. */
export function parseCampaignForm(formData: FormData): { data: CampaignFormData } | CampaignFormFailure {
  const raw = {
    workspace: formData.get("workspace"),
    name: formData.get("name") ?? "",
    audience: formData.get("audience") ?? "",
    objective: formData.get("objective"),
    objectiveDetails: formData.get("objectiveDetails") ?? "",
    channels: formData.getAll("channels"),
    desiredAction: formData.get("desiredAction"),
    targetUrl: formData.get("targetUrl") ?? "",
    keyMessage: formData.get("keyMessage") ?? "",
    campaignFiles: formData.getAll("campaignFiles"),
    offer: formData.get("offer") ?? "",
    contentType: formData.get("contentType") ?? "",
    tone: formData.get("tone") ?? "",
    recommendation: formData.get("recommendation") ?? "",
    excludedFacts: formData.getAll("excludedFacts"),
    excludedAttributes: formData.getAll("excludedAttributes"),
  };
  const parsed = campaignForm.safeParse(raw);
  if (parsed.success) return { data: parsed.data };
  if (raw.campaignFiles.length > MAX_CAMPAIGN_FILES) return { error: "tooManySources" };
  // Every channel unticked: said plainly, not as a field to check.
  if (raw.channels.length === 0) return { error: "channels" };
  const named = fieldError(parsed.error, raw, CAMPAIGN_TEXT_LIMITS);
  if (named) return { error: "field", ...named, field: named.field as CampaignTextField };
  return { error: "invalid" };
}
