import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifySignedRequest } from "@/lib/accounts/meta-signed-request";

const sign = (payload: object, secret: string) => {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${createHmac("sha256", secret).update(body).digest("base64url")}.${body}`;
};

describe("Meta's signed requests", () => {
  it("are read only when one of the app secrets signed them", () => {
    const request = sign({ algorithm: "HMAC-SHA256", user_id: "17841400000000001", issued_at: 1 }, "instagram-secret");
    expect(verifySignedRequest(request, ["meta-secret", "instagram-secret"])).toEqual({ userId: "17841400000000001" });
    expect(verifySignedRequest(request, ["meta-secret"])).toBeNull();
    expect(verifySignedRequest(request, [undefined])).toBeNull();
  });

  it("refuse anything altered, malformed or naming no proper user", () => {
    const request = sign({ algorithm: "HMAC-SHA256", user_id: "123" }, "s");
    const [signature, body] = request.split(".");
    const altered = `${signature}.${Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: "999" })).toString("base64url")}`;
    expect(verifySignedRequest(altered, ["s"])).toBeNull();
    expect(verifySignedRequest(`${signature}`, ["s"])).toBeNull();
    expect(verifySignedRequest(null, ["s"])).toBeNull();
    expect(verifySignedRequest(sign({ algorithm: "HMAC-SHA1", user_id: "1" }, "s"), ["s"])).toBeNull();
    expect(verifySignedRequest(sign({ user_id: "1; drop" }, "s"), ["s"])).toBeNull();
    expect(body).toBeTruthy();
  });
});
