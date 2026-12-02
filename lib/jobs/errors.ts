/** Fails the job for good: retrying cannot help. */
export class PermanentJobError extends Error {
  constructor(
    message: string,
    /** Shown to people on the source. */
    readonly userMessage = message,
  ) {
    super(message);
    this.name = "PermanentJobError";
  }
}

/**
 * No AI provider can do this right now (quota used up, or none can read this
 * kind of file). The job waits and tries again without using up an attempt.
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
