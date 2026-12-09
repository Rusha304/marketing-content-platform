import { describe, expect, it } from "vitest";
import { cloudflareImages, CloudflareImageError, imageType } from "@/lib/ai/cloudflare";
import { parseChain } from "@/lib/ai/models";

// Free illustrations and backgrounds from Cloudflare Workers AI.

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);

const fakeFetch = (answer: () => Response) => {
  const calls: { url: string; body: unknown; auth: string | null }[] = [];
  const run = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get("authorization") });
    return answer();
  }) as unknown as typeof fetch;
  return { run, calls };
};

describe("Cloudflare images", () => {
  it("reads FLUX's base64 answer, one request per image, to the account's model", async () => {
    const { run, calls } = fakeFetch(
      () => new Response(JSON.stringify({ success: true, result: { image: Buffer.from(JPEG).toString("base64") } }), { headers: { "content-type": "application/json" } }),
    );
    const images = await cloudflareImages({ accountId: "acct", token: "tok", model: "@cf/black-forest-labs/flux-1-schnell", prompt: "a cosy bedroom, soft light", count: 2, fetch: run });
    expect(images).toHaveLength(2);
    expect(imageType(images[0]!)).toBe("image/jpeg");
    expect(calls[0]!.url).toBe("https://api.cloudflare.com/client/v4/accounts/acct/ai/run/%40cf/black-forest-labs/flux-1-schnell");
    expect(calls[0]!.auth).toBe("Bearer tok");
    expect(calls[0]!.body).toMatchObject({ prompt: "a cosy bedroom, soft light", steps: 4 });
  });

  it("takes an image answered as bytes (Stable Diffusion XL)", async () => {
    const { run } = fakeFetch(() => new Response(PNG, { headers: { "content-type": "image/png" } }));
    const images = await cloudflareImages({ accountId: "a", token: "t", model: "@cf/stabilityai/stable-diffusion-xl-base-1.0", prompt: "p", count: 1, fetch: run });
    expect(imageType(images[0]!)).toBe("image/png");
  });

  it("fails with the status when the day's free allowance is used up, so the next model is tried", async () => {
    const { run } = fakeFetch(() => new Response(JSON.stringify({ success: false, errors: [{ code: 3036, message: "daily free allocation exceeded" }] }), { status: 429, headers: { "content-type": "application/json" } }));
    await expect(cloudflareImages({ accountId: "a", token: "t", model: "m", prompt: "p", count: 1, fetch: run })).rejects.toMatchObject({ status: 429 });
    await expect(cloudflareImages({ accountId: "a", token: "t", model: "m", prompt: "p", count: 1, fetch: run })).rejects.toBeInstanceOf(CloudflareImageError);
  });

  it("reads cloudflare links in a chain, model names with slashes and colons kept", () => {
    expect(parseChain("cloudflare:@cf/black-forest-labs/flux-1-schnell,openrouter:google/gemini-3.1-flash-lite-image")).toEqual([
      { provider: "cloudflare", model: "@cf/black-forest-labs/flux-1-schnell" },
      { provider: "openrouter", model: "google/gemini-3.1-flash-lite-image" },
    ]);
  });
});

describe("Azure images", () => {
  it("asks the deployment for images in the closest gpt-image size and reads them back", async () => {
    const { azureImages, azureSize } = await import("@/lib/ai/azure");
    const calls: { url: string; body: Record<string, unknown>; key: string | null }[] = [];
    const run = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)), key: new Headers(init.headers).get("api-key") });
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(PNG).toString("base64") }, { b64_json: Buffer.from(PNG).toString("base64") }] }), { headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const images = await azureImages({ endpoint: "https://res.openai.azure.com/", apiKey: "k", deployment: "gpt-image-1", prompt: "a cosy bedroom", count: 2, aspectRatio: "4:5", fetch: run });
    expect(images).toHaveLength(2);
    expect(calls[0]!.url).toBe("https://res.openai.azure.com/openai/deployments/gpt-image-1/images/generations?api-version=2025-04-01-preview");
    expect(calls[0]!.key).toBe("k");
    expect(calls[0]!.body).toMatchObject({ n: 2, size: "1024x1536", quality: "medium" });
    expect(azureSize("16:9")).toBe("1536x1024");
    expect(azureSize("1:1")).toBe("1024x1024");
  });

  it("fails with the status when the deployment has no quota, so the next model is tried", async () => {
    const { azureImages, AzureImageError } = await import("@/lib/ai/azure");
    const run = (async () => new Response(JSON.stringify({ error: { message: "Rate limit exceeded" } }), { status: 429 })) as unknown as typeof fetch;
    await expect(azureImages({ endpoint: "https://r.openai.azure.com", apiKey: "k", deployment: "d", prompt: "p", count: 1, fetch: run })).rejects.toBeInstanceOf(AzureImageError);
  });
});

describe("Azure FLUX deployments", () => {
  it("asks FLUX at its own endpoint, as Foundry's sample code does: Bearer key, model, width and height, one image a request", async () => {
    const { azureImages } = await import("@/lib/ai/azure");
    const calls: { url: string; body: Record<string, unknown>; auth: string | null }[] = [];
    const run = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get("authorization") });
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(PNG).toString("base64") }] }), { headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const flux = "https://res.services.ai.azure.com/providers/blackforestlabs/v1/flux-2-pro?api-version=preview";
    const images = await azureImages({ endpoint: "https://res.openai.azure.com/openai/v1", apiKey: "k", deployment: "FLUX.2-pro", prompt: "a cosy bedroom", count: 2, aspectRatio: "4:5", fluxEndpoint: flux, fetch: run });
    expect(images).toHaveLength(2);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe(flux);
    expect(calls[0]!.auth).toBe("Bearer k");
    expect(calls[0]!.body).toEqual({ prompt: "a cosy bedroom", model: "FLUX.2-pro", width: 1024, height: 1280, n: 1 });
  });

  it("gives FLUX the reference images as plain base64, in order, at most eight, and never as data URLs", async () => {
    const { azureImages } = await import("@/lib/ai/azure");
    const calls: { body: Record<string, unknown> }[] = [];
    const run = (async (_url: string, init: RequestInit) => {
      calls.push({ body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(PNG).toString("base64") }] }), { headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const references = Array.from({ length: 9 }, (_, i) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, i]));
    await azureImages({ endpoint: "https://res.openai.azure.com", apiKey: "k", deployment: "FLUX.2-pro", prompt: "the ad", count: 1, images: references, fetch: run });
    const body = calls[0]!.body;
    const fields = Object.keys(body).filter((key) => key.startsWith("input_image"));
    expect(fields).toEqual(["input_image", "input_image_2", "input_image_3", "input_image_4", "input_image_5", "input_image_6", "input_image_7", "input_image_8"]);
    fields.forEach((field, i) => expect(body[field]).toBe(Buffer.from(references[i]!).toString("base64")));
    expect(JSON.stringify(body)).not.toContain("data:");
  });

  it("makes a reference over 4 MB smaller before sending it", async () => {
    const { fluxReferences } = await import("@/lib/ai/azure");
    const { default: sharp } = await import("sharp");
    const noise = Buffer.alloc(1400 * 1400 * 3);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
    const big = new Uint8Array(await sharp(noise, { raw: { width: 1400, height: 1400, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer());
    expect(big.byteLength).toBeGreaterThan(4 * 1024 * 1024);
    const fields = await fluxReferences([big]);
    expect(Buffer.from(fields.input_image!, "base64").byteLength).toBeLessThan(4 * 1024 * 1024);
  });

  it("sends no references to a gpt-image deployment, and keeps the FLUX images already made when a later request fails", async () => {
    const { azureImages } = await import("@/lib/ai/azure");
    const bodies: string[] = [];
    const ok = () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(PNG).toString("base64") }] }), { headers: { "content-type": "application/json" } });
    const gpt = (async (_url: string, init: RequestInit) => (bodies.push(String(init.body)), ok())) as unknown as typeof fetch;
    await azureImages({ endpoint: "https://res.openai.azure.com", apiKey: "k", deployment: "gpt-image-1", prompt: "p", count: 1, images: [PNG], fetch: gpt });
    expect(bodies[0]).not.toContain("input_image");

    let asked = 0;
    const flaky = (async () => (++asked === 1 ? ok() : new Response("{}", { status: 500 }))) as unknown as typeof fetch;
    const images = await azureImages({ endpoint: "https://res.openai.azure.com", apiKey: "k", deployment: "FLUX.2-pro", prompt: "p", count: 3, fetch: flaky });
    expect(images).toHaveLength(1);
  });

  it("builds the FLUX endpoint from the resource when none is given", async () => {
    const { fluxUrl } = await import("@/lib/ai/azure");
    expect(fluxUrl("https://res.openai.azure.com/openai/v1", "FLUX.2-pro")).toBe("https://res.services.ai.azure.com/providers/blackforestlabs/v1/flux-2-pro?api-version=preview");
  });
});

describe("azure FLUX retries", () => {
  it("asks once more when a request fails with a server error", async () => {
    const { azureImages } = await import("@/lib/ai/azure");
    let calls = 0;
    const fetch = (async () => {
      calls += 1;
      if (calls === 1) return new Response("{}", { status: 500 });
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from("png").toString("base64") }] }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const images = await azureImages({ endpoint: "https://r.openai.azure.com", apiKey: "k", deployment: "FLUX.2-pro", prompt: "p", count: 1, fetch });
    expect(images).toHaveLength(1);
    expect(calls).toBe(2);
  });

  it("does not ask again when the request itself is refused", async () => {
    const { azureImages } = await import("@/lib/ai/azure");
    let calls = 0;
    const fetch = (async () => {
      calls += 1;
      return new Response("{}", { status: 400 });
    }) as unknown as typeof globalThis.fetch;
    await expect(azureImages({ endpoint: "https://r.openai.azure.com", apiKey: "k", deployment: "FLUX.2-pro", prompt: "p", count: 1, fetch })).rejects.toThrow();
    expect(calls).toBe(1);
  });
});

