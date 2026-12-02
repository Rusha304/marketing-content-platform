import { jsonSchema, type JSONSchema7, type Schema } from "ai";
import { z } from "zod";

/**
 * Keywords that bound a value. Gemini's constrained decoding refuses schemas
 * with many of them ("too many states for serving"); long length caps, array
 * limits, number bounds (Zod adds safe-integer bounds to every int), patterns
 * and formats are the usual causes.
 */
const LIMITS = new Set([
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "pattern",
  "format",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
]);

type JSONSchema7Definition = JSONSchema7 | boolean;

const SCHEMA_MAPS = new Set(["properties", "$defs", "definitions", "patternProperties"]);
const SCHEMA_LISTS = new Set(["anyOf", "oneOf", "allOf"]);

/** The schema without bounds. Property names are kept, even one called "format". */
export function withoutLimits(schema: JSONSchema7Definition): JSONSchema7Definition {
  if (typeof schema === "boolean") return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (LIMITS.has(key) || key === "$schema") continue;
    if (SCHEMA_MAPS.has(key) && value && typeof value === "object") {
      out[key] = Object.fromEntries(
        Object.entries(value as Record<string, JSONSchema7Definition>).map(([name, sub]) => [name, withoutLimits(sub)]),
      );
    } else if (SCHEMA_LISTS.has(key) && Array.isArray(value)) {
      out[key] = (value as JSONSchema7Definition[]).map(withoutLimits);
    } else if (key === "items" && value !== undefined) {
      out[key] = Array.isArray(value)
        ? (value as JSONSchema7Definition[]).map(withoutLimits)
        : withoutLimits(value as JSONSchema7Definition);
    } else if ((key === "additionalProperties" || key === "not") && value && typeof value === "object") {
      out[key] = withoutLimits(value as JSONSchema7Definition);
    } else {
      out[key] = value;
    }
  }
  return out as JSONSchema7;
}

const cache = new WeakMap<z.ZodType, Schema<unknown>>();

/**
 * What the model is asked to produce: the shape of `schema` without its
 * bounds. The answer is still checked against the full schema, and a failed
 * check counts as an invalid answer (which the router retries once).
 */
export function forModel<S extends z.ZodType>(schema: S): Schema<z.output<S>> {
  const known = cache.get(schema);
  if (known) return known as Schema<z.output<S>>;
  const loose = withoutLimits(z.toJSONSchema(schema, { target: "draft-7" }) as JSONSchema7) as JSONSchema7;
  const wire = jsonSchema<z.output<S>>(loose, {
    validate: (value) => {
      const parsed = schema.safeParse(value);
      return parsed.success ? { success: true, value: parsed.data } : { success: false, error: parsed.error };
    },
  });
  cache.set(schema, wire as Schema<unknown>);
  return wire;
}
