import { getFormatter, getTranslations } from "next-intl/server";
import { BlueskyForm } from "@/components/accounts/bluesky-form";
import { DisconnectButton } from "@/components/accounts/disconnect-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CHANNELS, type Channel } from "@/lib/campaigns/model";
import { hasScopes } from "@/lib/channels/analytics";
import { FACEBOOK_ANALYTICS_SCOPES, INSTAGRAM_ANALYTICS_SCOPES } from "@/lib/channels/analytics/graph";
import { isOAuthChannel, OAUTH, oauthCredentials } from "@/lib/channels/oauth";
import { createClient } from "@/lib/db/server";
import { env } from "@/lib/env";
import { hasEncryptionKey } from "@/lib/security/crypto";
import { getWorkspace } from "@/lib/workspaces/queries";

/** Permissions analytics needs, asked for only by "Turn on analytics". */
const analyticsScopes: Partial<Record<Channel, string[]>> = { instagram: INSTAGRAM_ANALYTICS_SCOPES, facebook: FACEBOOK_ANALYTICS_SCOPES };

const ERRORS = ["notAllowed", "notConfigured", "denied", "noPages", "notProfessional", "expired", "failed"] as const;

export default async function AccountsPage({ params, searchParams }: PageProps<"/[workspace]/settings/accounts">) {
  const { workspace: workspaceId } = await params;
  const query = await searchParams;
  const workspace = await getWorkspace(workspaceId);
  const [t, channels, format] = await Promise.all([getTranslations("accounts"), getTranslations("campaigns.channels"), getFormatter()]);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("social_accounts_safe")
    .select("id, provider, display_name, handle, status, created_at, expires_at, scopes")
    .eq("workspace_id", workspace.id)
    .order("created_at");
  if (error) throw new Error(`Could not load accounts: ${error.message}`);
  const owner = workspace.role === "owner";
  const mock = env().CHANNELS_MOCK;
  const keyReady = hasEncryptionKey();
  const connected = typeof query.connected === "string" && (CHANNELS as readonly string[]).includes(query.connected) ? (query.connected as Channel) : null;
  const failure = typeof query.error === "string" ? ERRORS.find((code) => code === query.error) : undefined;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-medium">{t("title")}</h2>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>
      {connected && (
        <Alert role="status">
          <AlertDescription>{t("connected", { provider: channels(connected) })}</AlertDescription>
        </Alert>
      )}
      {failure && (
        <Alert variant="destructive">
          <AlertDescription>{t(`errors.${failure}`)}</AlertDescription>
        </Alert>
      )}
      {mock && (
        <Alert>
          <AlertDescription>{t("mockMode")}</AlertDescription>
        </Alert>
      )}
      {owner && !keyReady && (
        <Alert variant="destructive">
          <AlertDescription>{t("errors.notConfigured")}</AlertDescription>
        </Alert>
      )}
      {!owner && <p className="text-sm text-muted-foreground">{t("ownersOnly")}</p>}

      {CHANNELS.map((channel) => {
        const accounts = (data ?? []).filter((account) => account.provider === channel);
        const configured = mock || !isOAuthChannel(channel) || oauthCredentials(channel) !== null;
        return (
          <section key={channel} aria-labelledby={`accounts-${channel}`} className="flex flex-col gap-3 rounded-lg border p-4" data-testid={`accounts-${channel}`}>
            <h3 id={`accounts-${channel}`} tabIndex={-1} className="text-sm font-medium outline-none">
              {channels(channel)}
            </h3>
            {accounts.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("none")}</p>
            ) : (
              <ul className="flex flex-col divide-y text-sm">
                {accounts.map((account) => (
                  <li key={account.id} className="flex flex-wrap items-center gap-2 py-2" data-testid="account" data-status={account.status}>
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium">{account.display_name || account.handle || t("removed")}</span>
                      {account.handle && account.handle !== account.display_name && (
                        <span className="text-muted-foreground"> · {account.handle}</span>
                      )}
                    </span>
                    <Badge variant={account.status === "active" ? "outline" : "destructive"}>{t(`status.${account.status!}`)}</Badge>
                    {account.status === "active" && account.expires_at && (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {t("expires", { date: format.dateTime(new Date(account.expires_at), { dateStyle: "medium", timeZone: workspace.timezone }) })}
                      </span>
                    )}
                    {owner && account.status !== "disconnected" && (
                      <DisconnectButton
                        workspace={workspace.id}
                        account={account.id!}
                        name={account.display_name || account.handle || channels(channel)}
                        heading={`accounts-${channel}`}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
            {owner &&
              keyReady &&
              (channel === "bluesky" ? (
                <BlueskyForm workspace={workspace.id} />
              ) : configured ? (
                // A form, not a link: only this page can start connecting an account.
                <form method="post" action={`/api/oauth/${channel}/start`} className="self-start">
                  <input type="hidden" name="workspace" value={workspace.id} />
                  <Button type="submit" variant="outline" size="sm">
                    {accounts.some((account) => account.status === "needs_reconnect") ? t("reconnect", { provider: channels(channel) }) : t("connect", { provider: channels(channel) })}
                  </Button>
                </form>
              ) : null)}
            {owner && keyReady && configured && !mock && analyticsScopes[channel] && accounts.some((account) => account.status === "active" && !hasScopes(account.scopes ?? [], analyticsScopes[channel]!)) && (
              // Asks again with the insights permissions; plain connecting never asks for them.
              <form method="post" action={`/api/oauth/${channel}/start`} className="flex flex-col gap-1 self-start">
                <input type="hidden" name="workspace" value={workspace.id} />
                <input type="hidden" name="analytics" value="1" />
                <Button type="submit" variant="outline" size="sm" className="self-start">
                  {t("analytics.turnOn")}
                </Button>
                <span className="text-xs text-muted-foreground">{t("analytics.help")}</span>
              </form>
            )}
            {owner && keyReady && channel !== "bluesky" && !configured && (
                <p className="text-xs text-muted-foreground">
                  {t("notConfigured", {
                    id: isOAuthChannel(channel) ? OAUTH[channel].credentials.id : "",
                    secret: isOAuthChannel(channel) ? OAUTH[channel].credentials.secret : "",
                  })}
                </p>
            )}
          </section>
        );
      })}
    </div>
  );
}
