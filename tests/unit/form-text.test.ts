import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseCampaignForm } from "@/lib/campaigns/form";
import { CHANNELS } from "@/lib/campaigns/model";
import { fieldError, formText, normaliseLineBreaks, optionalFormText, savedLength } from "@/lib/forms/text";

/** Text with `lines` line breaks, exactly `length` characters long when each break counts as one. */
function multiline(length: number, lines: number): string {
  const text = Array.from({ length: lines }, (_, i) => `Line ${i + 1}`).join("\n");
  return text + "x".repeat(length - text.length);
}

/** What a browser sends: every line break as "\r\n". */
const asSubmitted = (text: string) => text.replace(/\n/g, "\r\n");

function campaignData(fields: Record<string, string>) {
  const data = new FormData();
  data.set("workspace", "6f1c6f8e-8b1a-4c1e-9a55-1f2b3c4d5e6f");
  data.set("name", "Holiday sale");
  data.set("audience", "Shoppers aged 25 to 40");
  data.set("objective", "promotion");
  data.set("desiredAction", "learn_more");
  data.append("channels", CHANNELS[0]);
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe("normaliseLineBreaks", () => {
  it("turns CRLF and lone CR into LF, and leaves LF alone", () => {
    expect(normaliseLineBreaks("a\r\nb\rc\nd")).toBe("a\nb\nc\nd");
    expect(normaliseLineBreaks("\r\n\r\n")).toBe("\n\n");
    expect(normaliseLineBreaks("no breaks")).toBe("no breaks");
  });

  it("counts a submitted line break as one character, as the browser did", () => {
    const typed = multiline(490, 17);
    expect(asSubmitted(typed).length).toBe(506);
    expect(savedLength(asSubmitted(typed))).toBe(490);
  });
});

describe("formText", () => {
  it("normalises before trimming and checking the length", () => {
    const schema = formText().max(10);
    expect(schema.parse(" a\r\nb\r\nc ")).toBe("a\nb\nc");
    expect(schema.safeParse("12345\r\n6789").success).toBe(true);
    expect(schema.safeParse("12345\r\n67890").success).toBe(false);
  });

  it("optional text is null when empty", () => {
    expect(optionalFormText(5).parse("  \r\n ")).toBeNull();
  });

  it("names the field and why it failed", () => {
    const schema = z.object({ a: formText().min(1).max(3), b: formText().max(3) });
    const raw = { a: "ok", b: "1\r\n2\r\n3" };
    const parsed = schema.safeParse(raw);
    expect(parsed.success).toBe(false);
    expect(fieldError(parsed.error!, raw, { a: { max: 3, required: true }, b: { max: 3 } })).toEqual({
      field: "b",
      problem: "tooLong",
      max: 3,
      length: 5,
    });
  });
});

describe("parseCampaignForm", () => {
  it("accepts exactly 500 characters with line breaks in each long box, saved with LF", () => {
    const text = multiline(500, 19);
    const parsed = parseCampaignForm(
      campaignData({ keyMessage: asSubmitted(text), objectiveDetails: asSubmitted(text), offer: asSubmitted(text) }),
    );
    expect("data" in parsed).toBe(true);
    if (!("data" in parsed)) return;
    expect(parsed.data.keyMessage).toBe(text);
    expect(parsed.data.objectiveDetails).toBe(text);
    expect(parsed.data.offer).toBe(text);
    expect(parsed.data.offer).not.toContain("\r");
  });

  it.each(["keyMessage", "objectiveDetails", "offer"])("names %s when it is one character over", (field) => {
    const parsed = parseCampaignForm(campaignData({ [field]: asSubmitted(multiline(501, 17)) }));
    expect(parsed).toEqual({ error: "field", field, problem: "tooLong", max: 500, length: 501 });
  });

  it("names a campaign name of spaces only as required", () => {
    expect(parseCampaignForm(campaignData({ name: "   " }))).toEqual({ error: "field", field: "name", problem: "required" });
  });

  it("names a link that is not a web address", () => {
    expect(parseCampaignForm(campaignData({ targetUrl: "shop.example.test" }))).toEqual({ error: "field", field: "targetUrl", problem: "link" });
  });

  it("says so plainly when no channel is ticked", () => {
    const data = campaignData({});
    data.delete("channels");
    expect(parseCampaignForm(data)).toEqual({ error: "channels" });
  });

  it("falls back to invalid when no field is to blame", () => {
    const data = campaignData({});
    data.set("objective", "not-an-objective");
    expect(parseCampaignForm(data)).toEqual({ error: "invalid" });
  });
});
