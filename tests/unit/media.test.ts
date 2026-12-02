import { describe, expect, it } from "vitest";
import { mediaDurationSeconds } from "@/lib/ingest/media";

function box(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  return out;
}

function mvhd(timescale: number, duration: number, version = 0): Uint8Array {
  const body = new Uint8Array(version === 1 ? 32 : 20);
  const view = new DataView(body.buffer);
  view.setUint8(0, version);
  if (version === 1) {
    view.setUint32(20, timescale);
    view.setBigUint64(24, BigInt(duration));
  } else {
    view.setUint32(12, timescale);
    view.setUint32(16, duration);
  }
  return box("mvhd", body);
}

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

const ftyp = box("ftyp", new TextEncoder().encode("isom\0\0\0\0isom"));

describe("mediaDurationSeconds", () => {
  it("reads the header at the start of the file", () => {
    const file = concat(ftyp, box("moov", mvhd(1000, 12_500)), box("mdat", new Uint8Array(64)));
    expect(mediaDurationSeconds(file)).toBe(12.5);
  });

  it("reads the header at the end of the file", () => {
    const file = concat(ftyp, box("mdat", new Uint8Array(4096)), box("moov", mvhd(600, 54_000)));
    expect(mediaDurationSeconds(file)).toBe(90);
  });

  it("reads version 1 headers", () => {
    const file = concat(ftyp, box("moov", mvhd(90_000, 8_100_000, 1)));
    expect(mediaDurationSeconds(file)).toBe(90);
  });

  it("returns null for files without a movie header or with broken sizes", () => {
    expect(mediaDurationSeconds(ftyp)).toBeNull();
    const broken = concat(ftyp, box("moov", mvhd(1000, 1000)));
    new DataView(broken.buffer).setUint32(ftyp.length, 999_999);
    expect(mediaDurationSeconds(broken)).toBeNull();
    expect(mediaDurationSeconds(new Uint8Array(3))).toBeNull();
  });
});
