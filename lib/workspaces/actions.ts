"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth/session";
import { databaseFailure, type DatabaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { sendEmail } from "@/lib/email/send";
import { env } from "@/lib/env";
import {
  inviteSchema,
  roleChangeSchema,
  workspaceIdSchema,
  workspaceNameSchema,
  workspaceSettingsSchema,
} from "@/lib/validation";

export interface ActionState {
  error?: DatabaseFailure | "invalid";
  ok?: boolean;
}

export interface InviteState extends ActionState {
  email?: string;
  link?: string;
  emailed?: boolean;
}

function workspaceFrom(formData: FormData): string | null {
  const parsed = workspaceIdSchema.safeParse(formData.get("workspace"));
  return parsed.success ? parsed.data : null;
}

export async function createWorkspace(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const name = workspaceNameSchema.safeParse(formData.get("name"));
  if (!name.success) return { error: "invalid" };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_workspace", { workspace_name: name.data });
  if (error) return { error: databaseFailure(error) };
  redirect(`/${data}/dashboard`);
}

export async function updateWorkspace(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const workspace = workspaceFrom(formData);
  const parsed = workspaceSettingsSchema.safeParse({
    name: formData.get("name"),
    timezone: formData.get("timezone"),
    default_language: formData.get("default_language"),
  });
  if (!workspace || !parsed.success) return { error: "invalid" };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workspaces")
    .update(parsed.data)
    .eq("id", workspace)
    .select("id");
  if (error) return { error: databaseFailure(error) };
  // Row-level security returns no row, rather than an error, for non-owners.
  if (data.length === 0) return { error: "notAllowed" };

  revalidatePath(`/${workspace}`, "layout");
  return { ok: true };
}

export async function inviteMember(
  _previous: InviteState,
  formData: FormData,
): Promise<InviteState> {
  const user = await requireUser();
  const workspace = workspaceFrom(formData);
  const parsed = inviteSchema.safeParse({
    email: formData.get("email"),
    role: formData.get("role"),
  });
  if (!workspace || !parsed.success) return { error: "invalid" };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("invite_member", {
    ws: workspace,
    invitee_email: parsed.data.email,
    invitee_role: parsed.data.role,
  });
  if (error) return { error: databaseFailure(error) };
  const invitation = data[0];
  if (!invitation) return { error: "unexpected" };

  // Built from configuration, never from the request's Host header.
  const link = `${env().APP_URL}/invite/${invitation.token}`;

  const [t, roles, workspaceRow] = await Promise.all([
    getTranslations("email"),
    getTranslations("roles"),
    supabase.from("workspaces").select("name").eq("id", workspace).single(),
  ]);
  const workspaceName = workspaceRow.data?.name ?? "";
  const result = await sendEmail({
    to: parsed.data.email,
    subject: t("inviteSubject", { workspace: workspaceName }),
    text: t("inviteBody", {
      inviter: user.email,
      workspace: workspaceName,
      role: roles(parsed.data.role),
      link,
    }),
    idempotencyKey: `invite-${invitation.invitation_id}`,
  });

  revalidatePath(`/${workspace}/settings/members`);
  // The link is always returned to the owner, even when the email went out,
  // because a free Resend account only delivers to its own address.
  return { ok: true, email: parsed.data.email, link, emailed: result === "sent" };
}

export async function revokeInvitation(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const workspace = workspaceFrom(formData);
  const invitation = workspaceIdSchema.safeParse(formData.get("invitation"));
  if (!workspace || !invitation.success) return { error: "invalid" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_invitation", { invitation: invitation.data });
  if (error) return { error: databaseFailure(error) };
  revalidatePath(`/${workspace}/settings/members`);
  return { ok: true };
}

export async function changeRole(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const workspace = workspaceFrom(formData);
  const parsed = roleChangeSchema.safeParse({
    member: formData.get("member"),
    role: formData.get("role"),
  });
  if (!workspace || !parsed.success) return { error: "invalid" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("change_member_role", {
    member: parsed.data.member,
    new_role: parsed.data.role,
  });
  if (error) return { error: databaseFailure(error) };
  revalidatePath(`/${workspace}`, "layout");
  return { ok: true };
}

export async function removeMember(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const workspace = workspaceFrom(formData);
  const member = workspaceIdSchema.safeParse(formData.get("member"));
  if (!workspace || !member.success) return { error: "invalid" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_member", { member: member.data });
  if (error) return { error: databaseFailure(error) };
  revalidatePath(`/${workspace}`, "layout");
  return { ok: true };
}

export async function acceptInvitation(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const token = formData.get("token");
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) {
    return { error: "invalidInvitation" };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("accept_invitation", { invite_token: token });
  if (error) return { error: databaseFailure(error) };
  redirect(`/${data}/dashboard`);
}
