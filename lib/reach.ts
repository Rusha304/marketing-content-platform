import { unstable_rethrow } from "next/navigation";

/**
 * Calls a server action, returning null when it never got an answer (the
 * connection dropped, say). A thrown action error would otherwise reach the
 * page's error boundary and replace the whole page, taking typed input with it.
 * Next's own control flow (a redirect to sign-in, say) is passed on untouched.
 */
export async function reach<T>(call: () => Promise<T>): Promise<T | null> {
  try {
    return await call();
  } catch (error) {
    unstable_rethrow(error);
    return null;
  }
}
