import "server-only";

/**
 * Images from Cloudflare Workers AI (FLUX, Stable Diffusion XL): a free daily
 * allowance, used for illustrations and backgrounds (never words). A link
 * names the model as Cloudflare does, e.g.
 * "cloudflare:@cf/black-forest-labs/flux-1-schnell". When the day's free
 * allowance is used up Cloudflare answers with an error and the chain moves on
 * to its next model.
 */

/** What a model answer cost, by estimate: FLUX.1 [schnell] at 1024×1024, 4 steps (about $0.0007). */
export const CLOUDFLARE_IMAGE_COST_USD = 0.0007;

export class CloudflareImageError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "CloudflareImageError";
  }
}

const base64ToBytes = (value: string) => Uint8Array.from(Buffer.from(value, "base64"));

/** The image type from its first bytes: PNG, JPEG or WebP. */
export function imageType(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) return "image/webp";
  return "image/png";
}

/** One image per request (the models make one at a time); `count` requests in all, stopping at the first failure. */
export async function cloudflareImages(input: {
  accountId: string;
  token: string;
  model: string;
  prompt: string;
  count: number;
  signal?: AbortSignal;
  fetch?: typeof fetch;
}): Promise<Uint8Array[]> {
  const run = input.fetch ?? globalThis.fetch;
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(input.accountId)}/ai/run/${input.model
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;
  const images: Uint8Array[] = [];
  for (let i = 0; i < Math.min(Math.max(1, input.count), 4); i++) {
    const response = await run(url, {
      method: "POST",
      headers: { authorization: `Bearer ${input.token}`, "content-type": "application/json" },
      // FLUX.1 [schnell] takes at most 8 steps; 4 is its default and the cheapest good result.
      body: JSON.stringify({ prompt: input.prompt.slice(0, 2048), steps: 4 }),
      signal: input.signal,
    });
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok) {
      const detail = type.includes("json") ? JSON.stringify(await response.json().catch(() => ({}))).slice(0, 300) : (await response.text().catch(() => "")).slice(0, 300);
      throw new CloudflareImageError(`Cloudflare answered ${response.status}: ${detail}`, response.status);
    }
    if (type.startsWith("image/")) {
      images.push(new Uint8Array(await response.arrayBuffer()));
      continue;
    }
    const body = (await response.json().catch(() => null)) as { success?: boolean; result?: { image?: unknown }; errors?: unknown } | null;
    const image = body?.result?.image;
    if (!body || body.success === false || typeof image !== "string" || image.length === 0) {
      throw new CloudflareImageError(`Cloudflare gave no image: ${JSON.stringify(body?.errors ?? body).slice(0, 300)}`, 502);
    }
    images.push(base64ToBytes(image));
  }
  return images;
}
