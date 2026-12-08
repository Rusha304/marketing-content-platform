"use client";

import { EllipsisIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  endMemberSessions,
  memberFootprint,
  reinstateMember,
  removeMember,
  suspendMember,
  type Footprint,
  type MemberActionResult,
} from "@/lib/members/actions";
import { reach } from "@/lib/reach";

type Mode = "endSessions" | "suspend" | "remove";

/** The owner's menu on a member row: end their sessions, suspend or reinstate, remove. */
export function MemberActions({
  workspace,
  member,
  email,
  suspended,
  isYou,
  timeZone,
}: {
  workspace: string;
  member: string;
  email: string;
  suspended: boolean;
  isYou: boolean;
  /** The workspace's time zone, for when their scheduled posts go out. */
  timeZone: string;
}) {
  const t = useTranslations("members");
  const [mode, setMode] = useState<Mode | null>(null);
  const [pending, start] = useTransition();
  const report = useReport();

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className={buttonVariants({ variant: "ghost", size: "icon-sm" })} aria-label={t("actions", { email })}>
          <EllipsisIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          {!isYou && (
            <>
              <DropdownMenuItem onClick={() => setMode("endSessions")}>{t("endSessions")}</DropdownMenuItem>
              {suspended ? (
                <DropdownMenuItem
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      report(await reach(() => reinstateMember({ workspace, member })), t("reinstateDone", { email }));
                    })
                  }
                >
                  {t("reinstate")}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onClick={() => setMode("suspend")}>{t("suspend")}</DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem variant="destructive" onClick={() => setMode("remove")}>
            {t("remove")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={mode !== null} onOpenChange={(open) => !open && setMode(null)}>
        {mode && <ActionDialog key={mode} mode={mode} workspace={workspace} member={member} email={email} timeZone={timeZone} onDone={() => setMode(null)} />}
      </Dialog>
    </>
  );
}

function useReport() {
  const t = useTranslations("members");
  const common = useTranslations("common");
  return (result: MemberActionResult | null, done: string) => {
    if (!result) {
      toast.error(common("unexpectedError"));
      return false;
    }
    if (!result.ok) {
      toast.error(result.error === "unexpected" || result.error === "invalid" ? common("unexpectedError") : t(`errors.${result.error}`));
      return false;
    }
    const details = [
      t("woundDown", { cancelled: result.cancelled + result.cancelledOnAccounts, disconnected: result.disconnected }).trim(),
      result.invitationsWithdrawn ? t("invitationsWithdrawn", { count: result.invitationsWithdrawn }) : "",
    ]
      .filter(Boolean)
      .join(" ");
    toast.success(done, {
      description: [details, result.busyAccounts.length ? t("busyAccounts", { names: result.busyAccounts.join(", ") }) : ""].filter(Boolean).join(" ") || undefined,
    });
    return true;
  };
}

function ActionDialog({
  mode,
  workspace,
  member,
  email,
  timeZone,
  onDone,
}: {
  mode: Mode;
  workspace: string;
  member: string;
  email: string;
  timeZone: string;
  onDone: () => void;
}) {
  const t = useTranslations("members");
  const channels = useTranslations("campaigns.channels");
  const format = useFormatter();
  const id = useId();
  const [footprint, setFootprint] = useState<Footprint | "failed" | null>(null);
  const [reason, setReason] = useState("");
  const [scheduled, setScheduled] = useState<"keep" | "cancel">("cancel");
  const [accounts, setAccounts] = useState<"keep" | "disconnect">("keep");
  const [pending, start] = useTransition();
  const report = useReport();
  const needsFootprint = mode !== "endSessions";

  useEffect(() => {
    if (!needsFootprint) return;
    let live = true;
    void reach(() => memberFootprint({ workspace, member })).then((result) => {
      if (live) setFootprint(result && !("error" in result) ? result : "failed");
    });
    return () => {
      live = false;
    };
  }, [needsFootprint, workspace, member]);

  const confirm = () =>
    start(async () => {
      const ok =
        mode === "endSessions"
          ? report(await reach(() => endMemberSessions({ workspace, member })), t("endSessionsDone", { email }))
          : mode === "suspend"
            ? report(await reach(() => suspendMember({ workspace, member, reason, scheduled, accounts })), t("suspendDone", { email }))
            : report(await reach(() => removeMember({ workspace, member, scheduled, accounts })), t("removeDone", { email }));
      if (ok) onDone();
    });

  const title = mode === "endSessions" ? t("endSessionsTitle", { email }) : mode === "suspend" ? t("suspendTitle", { email }) : t("removeTitle", { email });
  const body = mode === "endSessions" ? t("endSessionsBody") : mode === "suspend" ? t("suspendBody") : t("removeBody");
  const ready = !needsFootprint || (footprint !== null && footprint !== "failed");
  const waitingOnAccounts = footprint && footprint !== "failed" ? footprint.accounts.reduce((sum, account) => sum + account.waiting, 0) : 0;

  return (
    <DialogContent className="sm:max-w-md" data-testid="member-dialog">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{body}</DialogDescription>
      </DialogHeader>

      {mode === "suspend" && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-reason`}>{t("reason")}</Label>
          <Textarea id={`${id}-reason`} value={reason} maxLength={500} rows={2} onChange={(event) => setReason(event.target.value)} />
        </div>
      )}

      {needsFootprint && footprint === null && (
        <p className="text-muted-foreground" role="status">
          {t("loadingFootprint")}
        </p>
      )}
      {footprint === "failed" && (
        <p className="text-destructive" role="alert">
          {t("footprintFailed")}
        </p>
      )}
      {footprint && footprint !== "failed" && (
        <div className="flex flex-col gap-4">
          <fieldset className="flex flex-col gap-2" data-testid="member-scheduled">
            <legend className="mb-1 font-medium">{t("scheduledChoice")}</legend>
            <p className="text-muted-foreground">{t("scheduled", { count: footprint.scheduled.length })}</p>
            {footprint.scheduled.length > 0 && (
              <>
                <ul className="flex flex-col gap-1 rounded-lg border bg-muted/40 px-3 py-2 tabular-nums">
                  {footprint.scheduled.slice(0, 5).map((post) => (
                    <li key={post.id}>
                      {t("scheduledItem", {
                        channel: channels(post.channel),
                        campaign: post.campaign,
                        // dateStyle cannot be combined with timeZoneName, so the parts are named one by one.
                        date: format.dateTime(new Date(post.scheduledAt), {
                          year: "numeric",
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                          timeZone,
                          timeZoneName: "short",
                        }),
                      })}
                    </li>
                  ))}
                </ul>
                <Choice
                  name={`${id}-scheduled`}
                  value={scheduled}
                  onChange={setScheduled}
                  options={[
                    ["cancel", t("cancelScheduled")],
                    ["keep", t("keepScheduled")],
                  ]}
                />
              </>
            )}
          </fieldset>
          <fieldset className="flex flex-col gap-2" data-testid="member-accounts">
            <legend className="mb-1 font-medium">{t("accountsChoice")}</legend>
            <p className="text-muted-foreground">{t("accounts", { count: footprint.accounts.length })}</p>
            {footprint.accounts.length > 0 && (
              <>
                <ul className="flex flex-col gap-1 rounded-lg border bg-muted/40 px-3 py-2">
                  {footprint.accounts.map((account) => (
                    <li key={account.id}>
                      {channels(account.provider as never)}
                      {account.name ? ` · ${account.name}` : ""}
                    </li>
                  ))}
                </ul>
                <Choice
                  name={`${id}-accounts`}
                  value={accounts}
                  onChange={setAccounts}
                  options={[
                    ["keep", t("keepAccounts")],
                    ["disconnect", t("disconnectAccounts")],
                  ]}
                />
                {accounts === "disconnect" && waitingOnAccounts > 0 && (
                  <p className="text-destructive" data-testid="disconnect-warning">
                    {t("disconnectCancels", { count: waitingOnAccounts })}
                  </p>
                )}
              </>
            )}
          </fieldset>
          {footprint.invitations > 0 && <p className="text-muted-foreground">{t("invitationsPending", { count: footprint.invitations })}</p>}
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          {t("cancel")}
        </Button>
        <Button type="button" variant={mode === "endSessions" ? "default" : "destructive"} disabled={pending || !ready} onClick={confirm}>
          {mode === "endSessions" ? t("endSessions") : mode === "suspend" ? t("suspend") : t("remove")}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

function Choice<T extends string>({
  name,
  value,
  onChange,
  options,
}: {
  name: string;
  value: T;
  onChange: (value: T) => void;
  options: [T, string][];
}) {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1">
      {options.map(([option, label]) => (
        <label key={option} className="flex items-center gap-2">
          <input type="radio" name={name} className="accent-primary" checked={value === option} onChange={() => onChange(option)} />
          {label}
        </label>
      ))}
    </div>
  );
}
