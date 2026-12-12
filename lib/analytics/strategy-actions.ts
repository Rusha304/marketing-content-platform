"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { formText } from "@/lib/forms/text";
import { StrategyDefinition } from "@/lib/analytics/strategy";
import { CONTENT_TYPES, TONES } from "@/lib/analytics/taxonomy";
import { requireUser } from "@/lib/auth/session";
import { canonicalLanguage, CHANNELS, DESIRED_ACTIONS, MAX_LANGUAGES, MAX_SOURCES, OBJECTIVES } from "@/lib/campaigns/model";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { kickJobRunner } from "@/lib/jobs/kick";
import { workspaceIdSchema } from "@/lib/validation";

export interface StrategyActionState {
  ok?: boolean;
  error?: "notAllowed" | "invalid" | "tooMany" | "rateLimited" | "unexpected";
}

const dimensionLists = ["contentTypes", "mediaKinds", "languages", "providers", "weekdays", "dayparts", "tones"] as const;

/** Saves a new strategy from the form: a name and the values ticked per dimension. */
export async function saveStrategy(_previous: StrategyActionState, formData: FormData): Promise<StrategyActionState> {
  const workspace = workspaceIdSchema.safeParse(formData.get("workspace"));
  const name = formText().min(1).max(80).safeParse(formData.get("name") ?? "");
  if (!workspace.success || !name.success) return { error: "invalid" };
  const raw: Record<string, unknown[]> = {};
  for (const key of dimensionLists) {
    const values = formData.getAll(key).map(String);
    if (values.length) raw[key] = key === "weekdays" ? values.map(Number) : values;
  }
  const definition = StrategyDefinition.safeParse(raw);
  if (!definition.success) return { error: "invalid" };
  await requireUser(`/${workspace.data}/strategies/compare`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_strategy", {
    ws: workspace.data,
    strategy: null as unknown as string,
    strategy_name: name.data,
    strategy_definition: definition.data,
  });
  if (error) {
    if (error.message === "too_many") return { error: "tooMany" };
    if (error.code === "23514" || error.code === "22023") return { error: "invalid" };
    return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  }
  revalidatePath(`/${workspace.data}/strategies`, "layout");
  return { ok: true };
}

export async function deleteStrategy(_previous: StrategyActionState, formData: FormData): Promise<StrategyActionState> {
  const parsed = z.object({ workspace: workspaceIdSchema, strategy: z.uuid() }).safeParse({ workspace: formData.get("workspace"), strategy: formData.get("strategy") });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/strategies/compare`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_strategy", { strategy: parsed.data.strategy });
  if (error) return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  revalidatePath(`/${parsed.data.workspace}/strategies`, "layout");
  return { ok: true };
}

export async function refreshRecommendations(workspace: string): Promise<StrategyActionState> {
  if (!workspaceIdSchema.safeParse(workspace).success) return { error: "invalid" };
  await requireUser(`/${workspace}/strategies`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("refresh_recommendations", { ws: workspace });
  if (error) {
    if (error.message === "rate_limited") return { error: "rateLimited" };
    return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  }
  kickJobRunner();
  return { ok: true };
}

export async function dismissRecommendation(workspace: string, recommendation: string): Promise<StrategyActionState> {
  if (!workspaceIdSchema.safeParse(workspace).success || !z.uuid().safeParse(recommendation).success) return { error: "invalid" };
  await requireUser(`/${workspace}/strategies`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("dismiss_recommendation", { recommendation });
  if (error) return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  revalidatePath(`/${workspace}/strategies`, "layout");
  return { ok: true };
}

export interface ExperimentFormState {
  error?: "notAllowed" | "invalidArms" | "rateLimited" | "languages" | "invalid" | "sources" | "unexpected";
}

const experimentForm = z.object({
  workspace: workspaceIdSchema,
  name: formText().min(1).max(120),
  audience: formText().min(1).max(500),
  objective: z.enum(OBJECTIVES),
  objectiveDetails: formText().max(500),
  channels: z.array(z.enum(CHANNELS)).min(1).max(CHANNELS.length),
  desiredAction: z.enum(DESIRED_ACTIONS),
  targetUrl: z.union([z.url({ protocol: /^https?$/ }).max(2048), z.literal("")]),
  keyMessage: formText().max(500),
  sources: z.array(z.uuid()).max(MAX_SOURCES),
  arms: z.array(z.enum(CONTENT_TYPES)).min(2).max(4),
  tone: z.union([z.enum(TONES), z.literal("")]).transform((value) => value || null),
  /** The arms' campaign names, written in the person's language by the form. */
  armNames: z.array(z.string().trim().min(1).max(120)).min(2).max(4),
});

/** One campaign per chosen content type from the same brief, then to the experiment's page. */
export async function startExperiment(_previous: ExperimentFormState, formData: FormData): Promise<ExperimentFormState> {
  const parsed = experimentForm.safeParse({
    workspace: formData.get("workspace"),
    name: formData.get("name") ?? "",
    audience: formData.get("audience") ?? "",
    objective: formData.get("objective"),
    objectiveDetails: formData.get("objectiveDetails") ?? "",
    channels: formData.getAll("channels"),
    desiredAction: formData.get("desiredAction"),
    targetUrl: formData.get("targetUrl") ?? "",
    keyMessage: formData.get("keyMessage") ?? "",
    sources: formData.getAll("sources"),
    arms: formData.getAll("arms"),
    tone: formData.get("tone") ?? "",
    armNames: formData.getAll("arms").map((type) => `${String(formData.get("name") ?? "").trim()}: ${String(formData.get(`armLabel-${String(type)}`) ?? type)}`.slice(0, 120)),
  });
  if (!parsed.success) {
    const arms = formData.getAll("arms").length;
    return { error: arms < 2 || arms > 4 ? "invalidArms" : "invalid" };
  }
  const form = parsed.data;
  if (new Set(form.arms).size !== form.arms.length) return { error: "invalidArms" };
  const languages = [...new Set(formData.getAll("languages").map(String).map(canonicalLanguage))];
  if (languages.some((tag) => tag === null) || languages.length < 1 || languages.length > MAX_LANGUAGES) return { error: "languages" };
  await requireUser(`/${form.workspace}/strategies/experiments`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("start_experiment", {
    ws: form.workspace,
    experiment_name: form.name,
    arm_types: form.arms,
    arm_names: form.armNames,
    campaign_audience: form.audience,
    campaign_objective: form.objective,
    campaign_objective_details: form.objectiveDetails,
    campaign_languages: languages as string[],
    campaign_channels: form.channels,
    campaign_action: form.desiredAction,
    campaign_link: form.targetUrl,
    campaign_message: form.keyMessage,
    source_ids: form.sources,
    ...(form.tone ? { campaign_tone: form.tone } : {}),
  });
  if (error) {
    if (error.message === "rate_limited") return { error: "rateLimited" };
    if (error.message === "invalid_arms") return { error: "invalidArms" };
    if (error.message === "invalid_sources") return { error: "sources" };
    if (error.code === "23514" || error.code === "22023") return { error: "invalid" };
    return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  }
  kickJobRunner();
  revalidatePath(`/${form.workspace}/strategies`, "layout");
  revalidatePath(`/${form.workspace}/campaigns`);
  redirect(`/${form.workspace}/strategies/experiments?experiment=${data}`);
}

export async function endExperiment(workspace: string, experiment: string): Promise<StrategyActionState> {
  if (!workspaceIdSchema.safeParse(workspace).success || !z.uuid().safeParse(experiment).success) return { error: "invalid" };
  await requireUser(`/${workspace}/strategies/experiments`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("end_experiment", { experiment });
  if (error) return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  revalidatePath(`/${workspace}/strategies`, "layout");
  return { ok: true };
}
