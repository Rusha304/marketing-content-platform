/**
 * Calls a server action, returning null when it never got an answer (the
 * connection dropped, say). A thrown action error would otherwise reach the
 * page's error boundary and replace the whole page, taking typed input with it.
 */
export async function reach<T>(call: () => Promise<T>): Promise<T | null> {
  try {
    return await call();
  } catch {
    return null;
  }
}
