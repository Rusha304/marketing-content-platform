import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import ko from "@/messages/ko.json";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  return Object.fromEntries(
    Object.entries(tree).flatMap(([key, value]) =>
      typeof value === "string"
        ? [[`${prefix}${key}`, value]]
        : Object.entries(flatten(value, `${prefix}${key}.`)),
    ),
  );
}

// Arguments only ({name} or {name, plural, ...}); plural branch bodies such as
// "{1 page}" differ between languages and are not arguments.
const placeholders = (text: string) =>
  [...new Set([...text.matchAll(/\{(\w+)\s*[,}]/g)].map((match) => match[1]))].sort();

const english = flatten(en);
const korean = flatten(ko);

describe("message files", () => {
  it("have the same keys in English and Korean", () => {
    expect(Object.keys(korean).sort()).toEqual(Object.keys(english).sort());
  });

  it.each(Object.keys(english))("%s uses the same placeholders", (key) => {
    expect(placeholders(korean[key] ?? "")).toEqual(
      placeholders(english[key] ?? ""),
    );
  });

  it("have no empty strings", () => {
    const empty = Object.entries({ ...english, ...korean })
      .filter(([, value]) => value.trim() === "")
      .map(([key]) => key);
    expect(empty).toEqual([]);
  });
});
