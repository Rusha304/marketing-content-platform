"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useActionState, useId, useState } from "react";
import { FormMessage } from "@/components/app/form-message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { MemberActions } from "@/components/settings/member-actions";
import { changeRole, inviteMember, revokeInvitation } from "@/lib/workspaces/actions";
import { ROLES, type Role } from "@/lib/validation";

export interface MemberRow {
  id: string;
  email: string;
  role: Role;
  isYou: boolean;
  suspended: boolean;
  suspendedAt: string | null;
  /** Owners only. */
  suspendedReason: string | null;
  /** Owners only; null when not known or never. */
  lastSignInAt: string | null;
}

export interface PendingInvite {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
}

function RoleOptions() {
  const t = useTranslations("roles");
  return ROLES.map((role) => (
    <option key={role} value={role}>
      {t(role)}
    </option>
  ));
}

function MemberItem({
  workspace,
  member,
  canManage,
  timeZone,
}: {
  workspace: string;
  member: MemberRow;
  canManage: boolean;
  timeZone: string;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const [roleState, roleAction, rolePending] = useActionState(changeRole, {});
  const id = useId();
  const date = (value: string) => format.dateTime(new Date(value), { dateStyle: "medium" });

  return (
    <li className="flex flex-col gap-2 py-3" data-testid="member-row" data-email={member.email} data-status={member.suspended ? "suspended" : "active"}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{member.email}</span>
            {member.isYou && <Badge variant="secondary">{t("members.you")}</Badge>}
            {member.suspended && (
              <Badge variant="outline" className="border-destructive/40 text-destructive">
                {t("members.suspendedBadge")}
              </Badge>
            )}
          </span>
          {canManage && (
            <span className="text-xs text-muted-foreground">
              {member.suspended && member.suspendedAt
                ? [t("members.suspendedSince", { date: date(member.suspendedAt) }), member.suspendedReason ? t("members.suspendedWhy", { reason: member.suspendedReason }) : null]
                    .filter(Boolean)
                    .join(" · ")
                : member.lastSignInAt
                  ? t("members.lastSignIn", { date: date(member.lastSignInAt) })
                  : t("members.neverSignedIn")}
            </span>
          )}
        </div>
        {canManage ? (
          <>
            <form action={roleAction} className="flex items-center gap-2">
              <input type="hidden" name="workspace" value={workspace} />
              <input type="hidden" name="member" value={member.id} />
              <Label htmlFor={`${id}-role`} className="sr-only">
                {t("members.changeRole", { email: member.email })}
              </Label>
              <NativeSelect
                key={member.role}
                id={`${id}-role`}
                name="role"
                defaultValue={member.role}
                className="w-32"
              >
                <RoleOptions />
              </NativeSelect>
              <Button type="submit" variant="outline" size="sm" disabled={rolePending}>
                {t("common.save")}
              </Button>
            </form>
            <MemberActions workspace={workspace} member={member.id} email={member.email} suspended={member.suspended} isYou={member.isYou} timeZone={timeZone} />
          </>
        ) : (
          <Badge variant="outline">{t(`roles.${member.role}`)}</Badge>
        )}
      </div>
      <FormMessage state={roleState} success={t("common.saved")} />
    </li>
  );
}

export function MemberList({
  workspace,
  members,
  canManage,
  timeZone,
}: {
  workspace: string;
  members: MemberRow[];
  canManage: boolean;
  /** The workspace's time zone, for dates the dialogs show. */
  timeZone: string;
}) {
  return (
    <ul className="divide-y rounded-lg border px-4">
      {members.map((member) => (
        <MemberItem key={member.id} workspace={workspace} member={member} canManage={canManage} timeZone={timeZone} />
      ))}
    </ul>
  );
}

function InviteLink({ link, email, emailed }: { link: string; email: string; emailed: boolean }) {
  const t = useTranslations();
  const [copied, setCopied] = useState(false);
  return (
    <div role="status" className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 text-sm">
      <p>
        {emailed ? t("members.inviteEmailed", { email }) : t("members.inviteCreated", { email })}{" "}
        {!emailed && t("members.inviteShareLink")}
      </p>
      <div className="flex gap-2">
        <Input readOnly value={link} aria-label={t("members.inviteShareLink")} data-testid="invite-link" />
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(link);
            setCopied(true);
          }}
        >
          {copied ? t("common.copied") : t("common.copy")}
        </Button>
      </div>
    </div>
  );
}

export function InviteForm({ workspace }: { workspace: string }) {
  const t = useTranslations();
  const [state, action, pending] = useActionState(inviteMember, {});
  const id = useId();

  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="workspace" value={workspace} />
        <div className="flex min-w-56 flex-1 flex-col gap-2">
          <Label htmlFor={`${id}-email`}>{t("members.inviteEmail")}</Label>
          <Input id={`${id}-email`} name="email" type="email" autoComplete="off" required />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-role`}>{t("members.inviteRole")}</Label>
          <NativeSelect id={`${id}-role`} name="role" defaultValue="editor" className="w-36">
            <RoleOptions />
          </NativeSelect>
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? t("common.loading") : t("members.sendInvite")}
        </Button>
      </form>
      <FormMessage state={state} invalid={t("members.errors.invalidEmail")} />
      {state.ok && state.link && (
        // Keyed by the link, so "Copied" resets for every new invite.
        <InviteLink
          key={state.link}
          link={state.link}
          email={state.email ?? ""}
          emailed={state.emailed ?? false}
        />
      )}
    </div>
  );
}

function PendingItem({ workspace, invite }: { workspace: string; invite: PendingInvite }) {
  const t = useTranslations();
  const format = useFormatter();
  const [state, action, pending] = useActionState(revokeInvitation, {});
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-0 flex-1 truncate">{invite.email}</span>
        <Badge variant="outline">{t(`roles.${invite.role}`)}</Badge>
        <span className="text-sm text-muted-foreground">
          {t("members.expires", {
            date: format.dateTime(new Date(invite.expiresAt), { dateStyle: "medium" }),
          })}
        </span>
        <form action={action}>
          <input type="hidden" name="workspace" value={workspace} />
          <input type="hidden" name="invitation" value={invite.id} />
          <Button type="submit" variant="outline" size="sm" disabled={pending}>
            {t("members.revoke")}
          </Button>
        </form>
      </div>
      <FormMessage state={state} />
    </li>
  );
}

export function PendingInvites({ workspace, invites }: { workspace: string; invites: PendingInvite[] }) {
  const t = useTranslations("members");
  if (invites.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("pendingEmpty")}</p>;
  }
  return (
    <ul className="divide-y rounded-lg border px-4">
      {invites.map((invite) => (
        <PendingItem key={invite.id} workspace={workspace} invite={invite} />
      ))}
    </ul>
  );
}
