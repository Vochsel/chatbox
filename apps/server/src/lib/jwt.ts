import { base64url, base64urlDecode, hmac, timingSafeEqual } from "./crypto";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const HEADER = base64url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));

export type AccessClaims = { sub: string; sid: string; iat: number; exp: number };

export async function signJwt(claims: AccessClaims, secret: string): Promise<string> {
  const payload = base64url(encoder.encode(JSON.stringify(claims)));
  const signature = base64url(await hmac(secret, `${HEADER}.${payload}`));
  return `${HEADER}.${payload}.${signature}`;
}

export async function verifyJwt(token: string, secret: string): Promise<AccessClaims | null> {
  const [header, payload, signature] = token.split(".");
  if (!header || !payload || !signature || header !== HEADER) return null;
  const expected = base64url(await hmac(secret, `${header}.${payload}`));
  if (!timingSafeEqual(expected, signature)) return null;
  try {
    const claims = JSON.parse(decoder.decode(base64urlDecode(payload))) as AccessClaims;
    if (typeof claims.exp !== "number" || claims.exp * 1000 < Date.now()) return null;
    return claims;
  } catch {
    return null;
  }
}
