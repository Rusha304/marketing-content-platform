import { describe, expect, it } from "vitest";
import { addressToCheck, checkUrl, ownDomainsFrom } from "@/lib/security/url-check";

const own = ["harbor-bakery.com"];

describe("link checks", () => {
  it("passes ordinary links", () => {
    for (const url of ["https://harbor-bakery.com/spring", "https://www.instagram.com/harborbakery", "http://example.org/a?b=c"]) {
      expect(checkUrl(url, own)).toMatchObject({ verdict: "ok", reasons: [] });
    }
  });

  it.each([
    ["javascript:alert(1)", "scheme"],
    ["data:text/html,<script>x</script>", "scheme"],
    ["file:///etc/passwd", "scheme"],
    ["https://harbor-bakery.com@evil.example/", "credentials"],
    ["https://user:pass@example.com/", "credentials"],
    ["https://example.com:8443/", "port"],
    ["http://2130706433/", "ipLiteral"],
    ["http://0177.0.0.1/", "ipLiteral"],
    ["http://0x7f.0.0.1/", "ipLiteral"],
    ["http://169.254.169.254/latest/meta-data", "ipLiteral"],
    ["http://[::ffff:169.254.169.254]/", "ipLiteral"],
    ["https://harbour-bakery.com/", "lookalike"],
    ["https://harbor-bakeryy.com/", "lookalike"],
    ["https://hаrbor-bakery.com/", "lookalike"],
    ["https://login.phish.test/", "knownBad"],
    ["https://cdn.malware.test/x.exe", "knownBad"],
    [`https://example.com/${"a".repeat(2100)}`, "tooLong"],
    ["not a url", "unparseable"],
  ])("blocks %s (%s)", (url, reason) => {
    const result = checkUrl(url, own);
    expect(result.verdict).toBe("block");
    expect(result.reasons).toContain(reason);
  });

  it("warns about shorteners and international domains without blocking them", () => {
    expect(checkUrl("https://bit.ly/3abc", own)).toMatchObject({ verdict: "warn", reasons: ["shortener"] });
    expect(checkUrl("https://xn--9n2bp8q.kr/", own)).toMatchObject({ verdict: "warn", reasons: ["punycode"] });
  });

  it("blocks a domain mixing scripts in one label", () => {
    // "pаypal" with a Cyrillic а, in punycode.
    const result = checkUrl(`https://${new URL("https://pаypal.com").hostname}/`, own);
    expect(result.reasons).toEqual(expect.arrayContaining(["punycode", "mixedScript"]));
    expect(result.verdict).toBe("block");
  });

  it("learns the business's own sites from its links", () => {
    expect(ownDomainsFrom(["https://www.harbor-bakery.co.kr/a", "https://shop.harbor-bakery.com/b", null, "nope"]).sort()).toEqual([
      "harbor-bakery.co.kr",
      "harbor-bakery.com",
    ]);
  });
});

describe("addresses written in a post", () => {
  it("check a link as written, assuming https:// when it names no scheme", () => {
    expect(addressToCheck("https://harbor-bakery.com/spring")).toBe("https://harbor-bakery.com/spring");
    expect(addressToCheck(" harbor-bakery.com/spring ")).toBe("https://harbor-bakery.com/spring");
    expect(addressToCheck("javascript:alert(1)")).toBe("javascript:alert(1)");
  });

  it("check an email address by its domain, so its name@ is not taken for a hidden user name", () => {
    expect(addressToCheck("hello@harbor-bakery.com")).toBe("https://harbor-bakery.com");
    expect(addressToCheck("mailto:hello@harbor-bakery.com?subject=Bread")).toBe("https://harbor-bakery.com");
    expect(checkUrl(addressToCheck("hello@example.test")).verdict).not.toBe("block");
    // An email at a lookalike of the business's own domain is still caught.
    expect(checkUrl(addressToCheck("hello@harb0r-bakery.com"), ["harbor-bakery.com"]).reasons).toContain("lookalike");
  });

  it("keep a user name hidden before a real link's host", () => {
    expect(checkUrl(addressToCheck("https://harbor-bakery.com@evil.example/login")).reasons).toContain("credentials");
  });
});
