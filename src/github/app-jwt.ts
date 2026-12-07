const encoder = new TextEncoder();

const base64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");

const derLength = (length: number): number[] =>
  length < 0x80 ? [length] : length < 0x100 ? [0x81, length] : [0x82, length >> 8, length & 0xff];

const pkcs8Of = (pkcs1: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> => {
  const algorithm = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const octets = [0x04, ...derLength(pkcs1.length)];
  const inner = [0x02, 0x01, 0x00, ...algorithm, ...octets];
  return Uint8Array.from([0x30, ...derLength(inner.length + pkcs1.length), ...inner, ...pkcs1]);
};

const signingKey = (stored: string): Promise<CryptoKey> => {
  const pem = stored.replace(/\\n/g, "\n");
  const pkcs1 = pem.includes("BEGIN RSA PRIVATE KEY");
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey("pkcs8", pkcs1 ? pkcs8Of(der) : der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
};

export const appJwt = async (appId: string, pem: string, now = Date.now()): Promise<string> => {
  const seconds = Math.floor(now / 1000);
  const encode = (value: unknown) => base64url(encoder.encode(JSON.stringify(value)));
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: seconds - 60, exp: seconds + 540, iss: /^\d+$/.test(appId) ? Number(appId) : appId })}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await signingKey(pem), encoder.encode(unsigned));
  return `${unsigned}.${base64url(new Uint8Array(signature))}`;
};
