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

/**
 * One schema node with `visit` applied to each schema inside it. Property
 * names are map keys, never keywords, so a property called "format" or
 * "default" is kept whatever `drop` says.
 */
function mapNode(
  schema: JSONSchema7,
  visit: (sub: JSONSchema7Definition) => JSONSchema7Definition,
  drop: (keyword: string) => boolean,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (drop(key)) continue;
    if (SCHEMA_MAPS.has(key) && value && typeof value === "object") {
      out[key] = Object.fromEntries(
        Object.entries(value as Record<string, JSONSchema7Definition>).map(([name, sub]) => [name, visit(sub)]),
      );
    } else if (SCHEMA_LISTS.has(key) && Array.isArray(value)) {
      out[key] = (value as JSONSchema7Definition[]).map(visit);
    } else if (key === "items" && value !== undefined) {
      out[key] = Array.isArray(value) ? (value as JSONSchema7Definition[]).map(visit) : visit(value as JSONSchema7Definition);
    } else if ((key === "additionalProperties" || key === "not") && value && typeof value === "object") {
      out[key] = visit(value as JSONSchema7Definition);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * The schema without bounds, and without the "default" Zod writes for
 * `.catch(null)`: it tells a model nothing, and not every provider is known
 * to accept it. Property names are kept, even one called "format".
 */
export function withoutLimits(schema: JSONSchema7Definition): JSONSchema7Definition {
  if (typeof schema === "boolean") return schema;
  return mapNode(schema, withoutLimits, (key) => LIMITS.has(key) || key === "$schema" || key === "default") as JSONSchema7;
}

/** Whether a value of null fits the schema as it stands. */
function allowsNull(schema: JSONSchema7Definition): boolean {
  if (typeof schema === "boolean") return schema;
  if (schema.type === "null" || (Array.isArray(schema.type) && schema.type.includes("null"))) return true;
  if (schema.const === null || schema.enum?.includes(null)) return true;
  return [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])].some(allowsNull);
}

/** The schema, or null: the same shape Zod writes for `.nullable()`, which every provider here already takes. */
function orNull(schema: JSONSchema7Definition): JSONSchema7Definition {
  if (allowsNull(schema)) return schema;
  if (typeof schema === "object" && schema.description !== undefined) {
    const { description, ...rest } = schema;
    return { description, anyOf: [rest, { type: "null" }] };
  }
  return { anyOf: [schema, { type: "null" }] };
}

/**
 * The schema in the form strict structured outputs accept. OpenRouter and
 * Groq ask for strict mode by default, and OpenAI-style strict mode refuses a
 * schema with a property missing from `required`, an object open to other
 * properties, or a "default". Refused, the call fails at once on every try.
 * So every property is listed as required, an optional one may be null
 * instead, and every object is closed.
 */
export function strictSchema(schema: JSONSchema7Definition): JSONSchema7Definition {
  if (typeof schema === "boolean") return schema;
  const out = mapNode(schema, strictSchema, (key) => key === "default" || key === "properties");
  if (schema.properties) {
    const required = new Set(schema.required ?? []);
    out.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([name, sub]) => {
        const strict = strictSchema(sub);
        return [name, required.has(name) ? strict : orNull(strict)];
      }),
    );
    out.required = Object.keys(schema.properties);
    out.additionalProperties = false;
  }
  return out as JSONSchema7;
}

/** The part of a schema that describes an object (or an array), looking inside `anyOf` for a nullable one. */
function shapeOf(schema: JSONSchema7Definition | undefined, kind: "object" | "array"): JSONSchema7 | undefined {
  if (schema === undefined || typeof schema === "boolean") return undefined;
  if (kind === "object" ? schema.properties !== undefined : schema.items !== undefined) return schema;
  for (const option of [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])]) {
    const found = shapeOf(option, kind);
    if (found) return found;
  }
  return undefined;
}

/**
 * The answer with the nulls that strictSchema invited taken out again: a null
 * for a property the original schema leaves optional, and does not allow to be
 * null, becomes a missing property, which is what Zod expects there. Nulls the
 * schema allows (a link, a fact id) are kept.
 */
export function withoutAddedNulls(value: unknown, schema: JSONSchema7Definition | undefined): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const items = shapeOf(schema, "array")?.items;
    if (items === undefined) return value;
    return value.map((item, i) => withoutAddedNulls(item, Array.isArray(items) ? items[i] : items));
  }
  const shape = shapeOf(schema, "object");
  if (!shape?.properties) return value;
  const required = new Set(shape.required ?? []);
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    const sub = shape.properties[key];
    if (item === null && sub !== undefined && !required.has(key) && !allowsNull(sub)) continue;
    out[key] = withoutAddedNulls(item, sub);
  }
  return out;
}

const cache = new WeakMap<z.ZodType, { loose?: Schema<unknown>; strict?: Schema<unknown> }>();

/**
 * What the model is asked to produce: the shape of `schema` without its
 * bounds, in strict form for providers that ask for strict mode. The answer
 * is still checked against the full schema, and a failed check counts as an
 * invalid answer (which the router retries once). Google's links keep the
 * plain form, which Gemini is known to take for every schema here.
 */
export function forModel<S extends z.ZodType>(schema: S, { strict = false }: { strict?: boolean } = {}): Schema<z.output<S>> {
  const known = cache.get(schema) ?? {};
  const kind = strict ? "strict" : "loose";
  const hit = known[kind];
  if (hit) return hit as Schema<z.output<S>>;
  const loose = withoutLimits(z.toJSONSchema(schema, { target: "draft-7" }) as JSONSchema7) as JSONSchema7;
  const wire = jsonSchema<z.output<S>>((strict ? strictSchema(loose) : loose) as JSONSchema7, {
    validate: (value) => {
      const parsed = schema.safeParse(withoutAddedNulls(value, loose));
      return parsed.success ? { success: true, value: parsed.data } : { success: false, error: parsed.error };
    },
  });
  cache.set(schema, { ...known, [kind]: wire as Schema<unknown> });
  return wire;
}
