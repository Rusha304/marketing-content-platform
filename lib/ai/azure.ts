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

/** FLUX deployments (Black Forest Labs, sold by Azure) make one image per request and take only the prompt, size and format. */
export const isFlux = (deployment: string) => /flux/i.test(deployment);

/** Makes `count` images (up to 4): in one request for gpt-image, one request each for FLUX. */
export async function azureImages(input: {
  endpoint: string;
  apiKey: string;
  deployment: string;
  prompt: string;
  count: number;
  aspectRatio?: string;
  signal?: AbortSignal;
  fetch?: typeof fetch;
}): Promise<Uint8Array[]> {
  const run = input.fetch ?? globalThis.fetch;
  const url = `${base(input.endpoint)}/openai/deployments/${encodeURIComponent(input.deployment)}/images/generations?api-version=${AZURE_API_VERSION}`;
  const count = Math.min(Math.max(1, input.count), 4);
  const flux = isFlux(input.deployment);
  const ask = async (n: number) => {
    const response = await run(url, {
      method: "POST",
      headers: { "api-key": input.apiKey, "content-type": "application/json" },
      body: JSON.stringify(
        flux
          ? { prompt: input.prompt.slice(0, 5000), n: 1, size: azureSize(input.aspectRatio), output_format: "png" }
          : { prompt: input.prompt.slice(0, 32000), n, size: azureSize(input.aspectRatio), quality: "medium", output_format: "png" },
      ),
      signal: input.signal,
    });
    const body = (await response.json().catch(() => null)) as { data?: { b64_json?: unknown }[]; error?: { message?: unknown } } | null;
    if (!response.ok) {
      throw new AzureImageError(`Azure answered ${response.status}: ${String(body?.error?.message ?? "").slice(0, 300)}`, response.status);
    }
    return (body?.data ?? []).flatMap((item) => (typeof item.b64_json === "string" && item.b64_json ? [Uint8Array.from(Buffer.from(item.b64_json, "base64"))] : []));
  };
  const images: Uint8Array[] = [];
  if (flux) for (let i = 0; i < count; i++) images.push(...(await ask(1)));
  else images.push(...(await ask(count)));
  if (images.length === 0) throw new AzureImageError("Azure gave no image.", 502);
  return images;
}
