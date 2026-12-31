// spec/work/index.md, "An issue is written from the code it is about, which is read only once the retainer is paid"
export interface Sources { readonly files: ReadonlyMap<string, string>; readonly whole: boolean }

const block = 512;
const mostFile = 500_000;
const mostSource = 20_000_000;

const textAt = (header: Uint8Array, from: number, length: number): string => {
  const field = header.subarray(from, from + length);
  const end = field.indexOf(0);
  return new TextDecoder().decode(end < 0 ? field : field.subarray(0, end));
};

const pathIn = (extended: string): string | undefined => /(?:^|\n)\d+ path=([^\n]*)\n/.exec(extended)?.[1];

export async function sourcesIn(packed: ReadableStream<Uint8Array<ArrayBuffer>>, wanted: (path: string) => boolean): Promise<Sources> {
  const reader = packed.pipeThrough(new DecompressionStream("gzip")).getReader();
  let chunk: Uint8Array = new Uint8Array();
  const take = async (size: number, keep: boolean): Promise<Uint8Array | undefined> => {
    const out = new Uint8Array(keep ? size : 0);
    let got = 0;
    while (got < size) {
      if (chunk.length === 0) {
        const next = await reader.read();
        if (next.done) return undefined;
        chunk = next.value;
        continue;
      }
      const part = chunk.subarray(0, size - got);
      if (keep) out.set(part, got);
      got += part.length;
      chunk = chunk.subarray(part.length);
    }
    return out;
  };
  const files = new Map<string, string>();
  let kept = 0;
  let whole = true;
  let longPath: string | undefined;
  for (;;) {
    const header = await take(block, true);
    if (header === undefined) throw new Error("the archive ends early");
    if (header[0] === 0) break;
    const size = Number.parseInt(textAt(header, 124, 12).trim() || "0", 8);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error("the archive is not one GitHub makes");
    const type = String.fromCharCode(header[156] ?? 0);
    const prefix = textAt(header, 345, 155);
    const named = longPath ?? (prefix === "" ? textAt(header, 0, 100) : `${prefix}/${textAt(header, 0, 100)}`);
    const path = named.slice(named.indexOf("/") + 1);
    const file = (type === "0" || type === "\0") && wanted(path);
    const fits = size <= mostFile && kept + size <= mostSource;
    const body = await take(size, (file && fits) || (type === "x" && size <= mostFile));
    if (body === undefined || (await take((block - (size % block)) % block, false)) === undefined) throw new Error("the archive ends early");
    longPath = type === "x" ? pathIn(new TextDecoder().decode(body)) : undefined;
    if (!file) continue;
    if (!fits) whole = false;
    else if (!body.includes(0)) {
      files.set(path, new TextDecoder().decode(body));
      kept += size;
    }
  }
  await reader.cancel();
  return { files, whole };
}
