import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DocumentReading, ExtractedFacts, ImageDescription, StyleProfile } from "@/lib/ai/schemas";
import { forModel, withoutLimits } from "@/lib/ai/wire";

const BOUNDS = /"(minLength|maxLength|minItems|maxItems|pattern|format|minimum|maximum|exclusiveMinimum|exclusiveMaximum)"/;

describe("the schema sent to a model", () => {
  it.each([
    ["DocumentReading", DocumentReading],
    ["ExtractedFacts", ExtractedFacts],
    ["ImageDescription", ImageDescription],
    ["StyleProfile", StyleProfile],
  ])("has no bounds for %s, but keeps its shape", async (_name, schema) => {
    const wire = JSON.stringify(await forModel(schema).jsonSchema);
    expect(wire).not.toMatch(BOUNDS);
    expect(wire).toContain('"required"');
  });

  it("keeps enums, nullability and property names that look like keywords", () => {
    const loose = withoutLimits(
      z.toJSONSchema(
        z.object({ format: z.string().max(3), pattern: z.enum(["a", "b"]), when: z.iso.date().nullable() }),
        { target: "draft-7" },
      ) as never,
    );
    const text = JSON.stringify(loose);
    expect(Object.keys((loose as { properties: object }).properties)).toEqual(["format", "pattern", "when"]);
    expect(text).toContain('"enum":["a","b"]');
    expect(text).toContain('"type":"null"');
    expect(text).not.toContain("maxLength");
  });

  it("still checks an answer against every bound", async () => {
    const wire = forModel(ExtractedFacts);
    const fact = {
      subject: "Plan",
      attribute: "price",
      valueText: "$19",
      valueNumber: 19,
      currency: "USD",
      valueDate: null,
      chunkOrdinal: 0,
      confidence: 0.9,
    };
    expect(await wire.validate!({ facts: [fact] })).toMatchObject({ success: true });
    expect(await wire.validate!({ facts: [{ ...fact, currency: "usd" }] })).toMatchObject({ success: false });
    expect(await wire.validate!({ facts: [{ ...fact, confidence: 2 }] })).toMatchObject({ success: false });
    expect(await wire.validate!({ facts: [{ ...fact, valueDate: "31/03/2027" }] })).toMatchObject({ success: false });
  });
});
