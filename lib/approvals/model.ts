import { z } from "zod";
import { CONTENT_TYPES } from "@/lib/analytics/taxonomy";
import { CHANNELS } from "@/lib/campaigns/model";
import { SIGNALS } from "@/lib/review/signals";

export const OBJECTIVES = ["promotion", "launch", "event", "awareness"] as const;

/** A rule's conditions; every key given must match one of its values. Mirrors private.valid_rule_match. */
export const ruleMatchSchema = z
  .object({
    signals: z.array(z.enum(SIGNALS)).min(1).max(20).optional(),
    channels: z.array(z.enum(CHANNELS)).min(1).max(20).optional(),
    languages: z.array(z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)).min(1).max(20).optional(),
    objectives: z.array(z.enum(OBJECTIVES)).min(1).max(20).optional(),
    content_types: z.array(z.enum(CONTENT_TYPES)).min(1).max(20).optional(),
  })
  .strict();

export type RuleMatch = z.infer<typeof ruleMatchSchema>;

export interface ApprovalRule {
  id: string;
  name: string;
  enabled: boolean;
  match: RuleMatch;
  ownersOnly: boolean;
  /** Posts not yet published that it applies to now. */
  matching: number;
}

/** Starting points for the form. */
export const PRESETS: { key: "money" | "dates" | "meta" | "promotional"; match: RuleMatch }[] = [
  { key: "money", match: { signals: ["price", "discount"] } },
  { key: "promotional", match: { content_types: ["promotional"] } },
  { key: "dates", match: { signals: ["date"] } },
  { key: "meta", match: { channels: ["instagram", "facebook"] } },
];
