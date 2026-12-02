/**
 * Reads the duration of an MP4 or QuickTime file from its movie header box
 * (moov/mvhd). The header may sit at the start or the end of the file, so the
 * whole buffer is walked box by box rather than scanning the first bytes.
 */
export function mediaDurationSeconds(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  function walk(start: number, end: number, path: string[]): number | null {
    let offset = start;
    while (offset + 8 <= end) {
      let size = view.getUint32(offset);
      const type = String.fromCharCode(
        view.getUint8(offset + 4),
        view.getUint8(offset + 5),
        view.getUint8(offset + 6),
        view.getUint8(offset + 7),
      );
      let header = 8;
      if (size === 1) {
        if (offset + 16 > end) return null;
        const big = view.getBigUint64(offset + 8);
        if (big > BigInt(end - offset)) return null;
        size = Number(big);
        header = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < header || offset + size > end) return null;

      if (type === "moov") return walk(offset + header, offset + size, [...path, type]);
      if (type === "mvhd" && path.at(-1) === "moov") {
        const body = offset + header;
        const version = view.getUint8(body);
        if (version === 1) {
          if (body + 32 > end) return null;
          const timescale = view.getUint32(body + 20);
          const duration = Number(view.getBigUint64(body + 24));
          return timescale ? duration / timescale : null;
        }
        if (body + 20 > end) return null;
        const timescale = view.getUint32(body + 12);
        const duration = view.getUint32(body + 16);
        return timescale ? duration / timescale : null;
      }
      offset += size;
    }
    return null;
  }

  return walk(0, bytes.byteLength, []);
}
