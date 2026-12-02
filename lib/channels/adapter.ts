import type { Channel } from "@/lib/campaigns/model";

/**
 * The interface every platform implements (the build spec's ChannelAdapter),
 * plus the context a publish needs to stay safe across retries and crashes.
 */

export interface AccountTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  refreshExpiresAt?: Date | null;
}

export interface SocialAccount {
  id: string;
  provider: Channel;
  externalId: string;
  displayName: string;
  handle: string | null;
  /** Non-secret provider details: a Bluesky PDS, an Instagram user id. */
  meta: Record<string, unknown>;
  tokens: AccountTokens;
}

export interface PublishImage {
  /** A public HTTPS address of the image (Instagram fetches media from a URL). */
  url: string;
  /** The image's bytes, for platforms that take an upload. */
  bytes: () => Promise<Uint8Array>;
  mime: "image/jpeg";
  width: number;
  height: number;
  /** Alternative text for people who cannot see the image. */
  alt: string;
}

export interface PublishInput {
  channel: Channel;
  language: string;
  /** The text as posted: caption, then hashtags, then the link. */
  text: string;
  caption: string;
  hashtags: string[];
  link: string | null;
  /** One image per slide, in order. */
  images: PublishImage[];
  /** Instagram's label for AI-made content. */
  aiGenerated: boolean;
}

export interface ValidationIssue {
  code:
    | "text_too_long"
    | "text_too_many_bytes"
    | "too_many_images"
    | "no_images"
    | "too_many_hashtags"
    | "too_many_mentions"
    | "image_not_public"
    | "image_shape"
    | "image_too_many_pixels"
    | "link_not_allowed"
    | "other";
  /** For the sentence the interface writes in the reader's language. */
  params?: Record<string, string | number>;
  /** English, for logs. */
  message: string;
}

/** What a multi-step publish has done so far. `finalSent` is set just before the call that makes the post public. */
export type ProviderState = Record<string, unknown> & { finalSent?: boolean };

export type PublishResult =
  | { status: "published"; externalId: string; permalink: string }
  | { status: "pending"; state: ProviderState; retryAfterSec: number }
  | {
      status: "failed";
      retryable: boolean;
      error: string;
      code?: string;
      /**
       * For a wait the platform sets (a daily publishing limit): try again
       * after this long, without using up an attempt.
       */
      retryAfterSec?: number;
    };

export interface PublishContext {
  fetch: typeof fetch;
  /**
   * Saves progress before going on. An adapter MUST call this with
   * finalSent: true immediately before the request that publishes the post:
   * if the run dies after that, the post may be live, and it is not retried
   * blindly (a duplicate is worse than a late post).
   */
  checkpoint: (state: ProviderState) => Promise<void>;
  /** Stores tokens the adapter renewed on the way (a refreshed session, say). */
  saveTokens: (tokens: AccountTokens) => Promise<void>;
}

export interface ChannelAdapter {
  provider: Channel;
  connectType: "oauth" | "app_password";
  refreshToken?(account: SocialAccount, context: { fetch: typeof fetch }): Promise<AccountTokens>;
  validate(post: PublishInput): ValidationIssue[];
  /**
   * Publishes the post, carrying on from `state`. Called again with
   * finalSent: true after a run stopped once the final request was out: the
   * adapter then never sends that request again. It returns "published" when
   * what it saved proves the post is live (an id, a record it can look up),
   * and otherwise fails, so a person checks the account.
   */
  publish(account: SocialAccount, post: PublishInput, state: ProviderState, context: PublishContext): Promise<PublishResult>;
}

/** Thrown when renewed tokens are saved for an account that was disconnected meanwhile. */
export class AccountGoneError extends Error {
  constructor() {
    super("The account was disconnected.");
    this.name = "AccountGoneError";
  }
}

/** Thrown by refreshToken when the account must be connected again. */
export class ReconnectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReconnectError";
  }
}
