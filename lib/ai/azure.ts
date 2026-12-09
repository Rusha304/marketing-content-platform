import "server-only";

/**
 * Images from Azure OpenAI in Microsoft Foundry (gpt-image-1, gpt-image-1-mini,
 * gpt-image-1.5 ...), paid from the Azure subscription's credit. A link names
 * the deployment, e.g. "azure:gpt-image-1" (the name given when the model was
 * deployed in Foundry). The resource's endpoint and key come from
 * AZURE_OPENAI_ENDPOINT and AZURE_OPENAI_API_KEY.
 */

export const AZURE_API_VERSION = "2025-04-01-preview";

/** What one 1024px image costs, by estimate (medium quality): the mini model is a fraction of the full one. */
export function azureImageCost(deployment: string): number {
  if (/flux/i.test(deployment)) return 0.04;
  return /mini/i.test(deployment) ? 0.011 : 0.042;
}

export class AzureImageError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AzureImageError";
  }
}

/** The size gpt-image models take that is closest to the wanted shape. */
export function azureSize(aspectRatio: string | undefined): "1024x1024" | "1024x1536" | "1536x1024" {
  const [w, h] = (aspectRatio ?? "1:1").split(":").map(Number);
  if (!w || !h) return "1024x1024";
  const ratio = w / h;
  if (ratio > 1.2) return "1536x1024";
  if (ratio < 0.83) return "1024x1536";
  return "1024x1024";
}

const base = (endpoint: string) => endpoint.replace(/\/+$/, "").replace(/\/openai.*$/, "");

/** FLUX deployments (Black Forest Labs, sold by Azure) have their own endpoint and make one image per request. */
/** How long one FLUX request may take before it is asked again. */
export const FLUX_TRY_MS = 40_000;

export const isFlux = (deployment: string) => /flux/i.test(deployment);

/** FLUX takes pixel sizes (multiples of 16, about a megapixel): the one closest to the wanted shape. */
export function fluxSize(aspectRatio: string | undefined): { width: number; height: number } {
  const [w, h] = (aspectRatio ?? "1:1").split(":").map(Number);
  const ratio = w && h ? w / h : 1;
  if (ratio >= 1.6) return { width: 1344, height: 704 };
  if (ratio > 1.15) return { width: 1216, height: 832 };
  if (ratio <= 0.6) return { width: 768, height: 1344 };
  if (ratio < 0.87) return { width: 1024, height: 1280 };
  return { width: 1024, height: 1024 };
}

/**
 * Where a FLUX deployment answers: AZURE_FLUX_ENDPOINT as Foundry's sample code
 * shows it (".../providers/blackforestlabs/...?api-version=..."), else the
 * same path built from the resource's endpoint.
 */
export function fluxUrl(endpoint: string, deployment: string, fluxEndpoint?: string): string {
  if (fluxEndpoint) return fluxEndpoint;
  const host = new URL(endpoint).host.replace(".openai.azure.com", ".services.ai.azure.com").replace(".cognitiveservices.azure.com", ".services.ai.azure.com");
  return `https://${host}/providers/blackforestlabs/v1/${deployment.toLowerCase().replace(/\./g, "-")}?api-version=preview`;
}

/** The most reference images FLUX takes: input_image, then input_image_2 to input_image_8. */
export const FLUX_MAX_REFERENCES = 8;
/** A reference larger than this is made smaller first: a few large ones could sink the request. */
const FLUX_REFERENCE_BYTES = 4 * 1024 * 1024;

/**
 * The reference images as FLUX takes them: plain base64 (a "data:" URL is
 * refused with a server error), in order, at most eight, each over ~4 MB
 * made smaller (PNG kept for a picture with transparency, such as a cutout).
 */
export async function fluxReferences(images: readonly Uint8Array[]): Promise<Record<string, string>> {
  const fields: Record<string, string> = {};
  const list = images.filter((bytes) => bytes.byteLength > 0).slice(0, FLUX_MAX_REFERENCES);
  for (const [index, bytes] of list.entries()) {
    const small = bytes.byteLength > FLUX_REFERENCE_BYTES ? await shrink(bytes) : bytes;
    fields[index === 0 ? "input_image" : `input_image_${index + 1}`] = Buffer.from(small).toString("base64");
  }
  return fields;
}

async function shrink(bytes: Uint8Array): Promise<Uint8Array> {
  const { default: sharp } = await import("sharp");
  const image = sharp(bytes, { limitInputPixels: 50_000_000 }).rotate().resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true });
  const { hasAlpha } = await image.metadata();
  const out = hasAlpha ? await image.png({ compressionLevel: 9 }).toBuffer() : await image.jpeg({ quality: 88 }).toBuffer();
  return new Uint8Array(out);
}

/**
 * Makes `count` images (up to 4): in one request for gpt-image, one request
 * each for FLUX. FLUX is given `images` as references (the product, the
 * logo, the image to edit); gpt-image's generations endpoint takes none, so
 * they are left out for it.
 */
export async function azureImages(input: {
  endpoint: string;
  apiKey: string;
  deployment: string;
  prompt: string;
  count: number;
  aspectRatio?: string;
  signal?: AbortSignal;
  fetch?: typeof fetch;
  /** FLUX's endpoint, from AZURE_FLUX_ENDPOINT. */
  fluxEndpoint?: string;
  /** Images the model works from, in the order the prompt names them (FLUX only). */
  images?: readonly Uint8Array[];
}): Promise<Uint8Array[]> {
  const run = input.fetch ?? globalThis.fetch;
  const url = `${base(input.endpoint)}/openai/deployments/${encodeURIComponent(input.deployment)}/images/generations?api-version=${AZURE_API_VERSION}`;
  const count = Math.min(Math.max(1, input.count), 4);
  const flux = isFlux(input.deployment);
  const references = flux && input.images?.length ? await fluxReferences(input.images) : {};
  const ask = async (n: number, signal: AbortSignal | undefined = input.signal) => {
    const response = flux
      ? await run(fluxUrl(input.endpoint, input.deployment, input.fluxEndpoint), {
          method: "POST",
          headers: { authorization: `Bearer ${input.apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ prompt: input.prompt.slice(0, 5000), model: input.deployment, ...fluxSize(input.aspectRatio), n: 1, ...references }),
          signal,
        })
      : await run(url, {
          method: "POST",
          headers: { "api-key": input.apiKey, "content-type": "application/json" },
          body: JSON.stringify({ prompt: input.prompt.slice(0, 32000), n, size: azureSize(input.aspectRatio), quality: "medium", output_format: "png" }),
          signal: input.signal,
        });
    const body = (await response.json().catch(() => null)) as { data?: { b64_json?: unknown }[]; error?: { message?: unknown } } | null;
    if (!response.ok) {
      throw new AzureImageError(`Azure answered ${response.status}: ${String(body?.error?.message ?? "").slice(0, 300)}`, response.status);
    }
    return (body?.data ?? []).flatMap((item) => (typeof item.b64_json === "string" && item.b64_json ? [Uint8Array.from(Buffer.from(item.b64_json, "base64"))] : []));
  };
  const images: Uint8Array[] = [];
  if (flux) {
    // One image a request, side by side (one at a time, three took about as long as the whole time limit);
    // the images that came back are kept when another request fails.
    // A FLUX image takes 10–20 seconds, but now and then a request never answers: each gets FLUX_TRY_MS,
    // then one more try, so a single stuck request does not use up the whole time limit.
    const once = () => ask(1, input.signal ? AbortSignal.any([input.signal, AbortSignal.timeout(FLUX_TRY_MS)]) : AbortSignal.timeout(FLUX_TRY_MS));
    const tried = async () => {
      try {
        return await once();
      } catch (error) {
        const retry = !input.signal?.aborted && !(error instanceof AzureImageError && error.status >= 400 && error.status < 500);
        if (!retry) throw error;
        return once();
      }
    };
    const settled = await Promise.allSettled(Array.from({ length: count }, tried));
    for (const result of settled) if (result.status === "fulfilled") images.push(...result.value);
    const failed = settled.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (images.length === 0 && failed) throw failed.reason;
  } else images.push(...(await ask(count)));
  if (images.length === 0) throw new AzureImageError("Azure gave no image.", 502);
  return images;
}
