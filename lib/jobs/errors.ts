/** Codes the interface translates (library.sourceErrors.*). */
export type FailureCode =
  | "duplicate"
  | "unsupportedType"
  | "tooLarge"
  | "videoTooLong"
  | "videoUnreadable"
  | "uploadMissing"
  | "scanTooLarge"
  | "urlRefused"
  | "unsafeFile"
  | "unsafeLink"
  | "imageTooLarge"
  | "quota"
  | "failed";

/** Fails the job for good: retrying cannot help. */
export class PermanentJobError extends Error {
  constructor(
    message: string,
    readonly code: FailureCode,
    /** English text for logs and the database; people see the translated code. */
    readonly userMessage = message,
    readonly params: Record<string, string | number> = {},
  ) {
    super(message);
    this.name = "PermanentJobError";
  }
}

/**
 * No AI provider can take this right now: every one is rate-limited, or none
 * is set up. The job waits and tries again without using up an attempt.
 * Timeouts and server errors are not this: they count as failed attempts, so
 * a model that is simply too slow cannot keep a job waiting forever.
 */
export class WaitForModelError extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds = 15 * 60,
  ) {
    super(message);
    this.name = "WaitForModelError";
  }
}

/**
 * The job is not finished but should run again later: a publish waiting for
 * a platform to process media, or one backing off after a temporary error.
 * Its own retry count lives with what it works on, so the attempt is given
 * back here.
 */
export class RetryLaterError extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds: number,
  ) {
    super(message);
    this.name = "RetryLaterError";
  }
}
