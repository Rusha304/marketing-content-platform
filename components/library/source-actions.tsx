"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { deleteSource, dismissOfferHint, moveSourceToCampaign, relabelSource, retrySource } from "@/lib/library/actions";
import { reach } from "@/lib/reach";

export interface CampaignChoice {
  id: string;
  name: string;
}

/**
 * A Library file that looks like a one-time offer: it probably belongs to one
 * campaign, and new campaigns leave it out. It can move to that campaign, or
 * stay a business file.
 */
export function OfferHint({
  workspace,
  source,
  name,
  canEdit,
  campaigns,
}: {
  workspace: string;
  source: string;
  name: string;
  canEdit: boolean;
  /** The workspace's campaigns, newest first. */
  campaigns: CampaignChoice[];
}) {
  const t = useTranslations();
  const [state, action, pending] = useActionState(dismissOfferHint, {});
  useEffect(() => {
    if (state.error) toast.error(t("common.unexpectedError"));
  }, [state, t]);
  return (
    <div className="mt-1 flex flex-col items-start gap-1 text-xs text-muted-foreground" data-testid="offer-hint">
      <span>{t("library.offerHint.text")}</span>
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <MoveToCampaign workspace={workspace} source={source} name={name} campaigns={campaigns} />
          <form action={action}>
            <input type="hidden" name="workspace" value={workspace} />
            <input type="hidden" name="source" value={source} />
            <Button type="submit" variant="outline" size="sm" disabled={pending}>
              {t("library.offerHint.keep")}
            </Button>
          </form>
        </div>
      )}
    </div>
  );
}

const NEW_CAMPAIGN = "new";

/** "Move to a campaign": the workspace's campaigns, newest first, or the new-campaign form. */
function MoveToCampaign({ workspace, source, name, campaigns }: { workspace: string; source: string; name: string; campaigns: CampaignChoice[] }) {
  const t = useTranslations("library.offerHint");
  const common = useTranslations("common");
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<string>(campaigns[0]?.id ?? NEW_CAMPAIGN);
  const [pending, start] = useTransition();
  const move = (data: FormData) =>
    start(async () => {
      const result = await reach(() => moveSourceToCampaign({}, data));
      if (result?.ok) {
        toast.success(t("moved", { name: campaigns.find((row) => row.id === result.campaign)?.name ?? "" }));
        setOpen(false);
        return;
      }
      toast.error(result?.error === "alreadyThere" ? t("alreadyThere") : common("unexpectedError"));
    });
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        {t("move")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="[overflow-wrap:anywhere]">{t("moveTitle", { name })}</DialogTitle>
            <DialogDescription>{t("moveHelp")}</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (choice === NEW_CAMPAIGN || pending) return;
              move(new FormData(event.currentTarget));
            }}
            className="flex flex-col gap-4"
          >
            <input type="hidden" name="workspace" value={workspace} />
            <input type="hidden" name="source" value={source} />
            <fieldset className="flex min-w-0 flex-col gap-1">
              <legend className="mb-1 text-sm font-medium">{t("campaigns")}</legend>
              <div className="flex max-h-64 flex-col divide-y overflow-y-auto rounded-md border" data-testid="move-campaigns">
                {campaigns.map((campaign) => (
                  <label key={campaign.id} className="flex min-w-0 items-center gap-2 px-3 py-2 text-sm">
                    <input
                      type="radio"
                      name="campaign"
                      value={campaign.id}
                      checked={choice === campaign.id}
                      onChange={() => setChoice(campaign.id)}
                      className="shrink-0"
                    />
                    <span className="min-w-0 truncate" title={campaign.name}>
                      {campaign.name}
                    </span>
                  </label>
                ))}
                <label className="flex items-center gap-2 px-3 py-2 text-sm">
                  <input
                    type="radio"
                    name="campaign"
                    value={NEW_CAMPAIGN}
                    checked={choice === NEW_CAMPAIGN}
                    onChange={() => setChoice(NEW_CAMPAIGN)}
                    className="shrink-0"
                  />
                  {t("newCampaign")}
                </label>
              </div>
              {choice === NEW_CAMPAIGN && <p className="text-xs text-muted-foreground">{t("newCampaignNote")}</p>}
            </fieldset>
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />}>{common("cancel")}</DialogClose>
              {choice === NEW_CAMPAIGN ? (
                <Link href={`/${workspace}/campaigns/new`} className={buttonVariants()}>
                  {t("openForm")}
                </Link>
              ) : (
                <Button type="submit" disabled={pending}>
                  {t("submit")}
                </Button>
              )}
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function RetryButton({ workspace, source }: { workspace: string; source: string }) {
  const t = useTranslations();
  const [state, action, pending] = useActionState(retrySource, {});
  useEffect(() => {
    if (state.error) toast.error(t("common.unexpectedError"));
  }, [state, t]);
  return (
    <form action={action}>
      <input type="hidden" name="workspace" value={workspace} />
      <input type="hidden" name="source" value={source} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {t("library.retry")}
      </Button>
    </form>
  );
}

export function DeleteButton({ workspace, source, name }: { workspace: string; source: string; name: string }) {
  const t = useTranslations();
  const router = useRouter();
  const [state, action, pending] = useActionState(deleteSource, {});
  useEffect(() => {
    if (state.ok) {
      toast.success(t("library.deleted"));
      router.push(`/${workspace}/library`);
    } else if (state.error) {
      toast.error(
        state.error === "brandLogo"
          ? t("library.logoOwnerOnly")
          : state.error === "notAllowed"
            ? t("library.readOnly")
            : t("common.unexpectedError"),
      );
    }
  }, [state, t, router, workspace]);
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!window.confirm(t("library.deleteConfirm", { name }))) event.preventDefault();
      }}
    >
      <input type="hidden" name="workspace" value={workspace} />
      <input type="hidden" name="source" value={source} />
      <Button type="submit" variant="destructive" size="sm" disabled={pending}>
        {t("library.delete")}
      </Button>
    </form>
  );
}

/** The AI's suggested label for an upload, with a way to apply it. */
export function SuggestedRole({ workspace, source, role, canEdit }: { workspace: string; source: string; role: "fact_source" | "style_reference" | "asset_only"; canEdit: boolean }) {
  const t = useTranslations();
  const [state, action, pending] = useActionState(relabelSource, {});
  useEffect(() => {
    if (state.ok) toast.success(t("library.relabeled"));
    else if (state.error) toast.error(t("common.unexpectedError"));
  }, [state, t]);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/40 px-3 py-2 text-sm" data-testid="suggested-role">
      <span>{t("library.suggestedRole", { role: t(`library.roles.${role}`) })}</span>
      {canEdit && (
        <>
          <input type="hidden" name="workspace" value={workspace} />
          <input type="hidden" name="source" value={source} />
          <input type="hidden" name="role" value={role} />
          <Button type="submit" variant="outline" size="sm" disabled={pending}>
            {t("library.applySuggestedRole")}
          </Button>
        </>
      )}
    </form>
  );
}
