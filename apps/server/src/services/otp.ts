import type { Env } from "../env";
import { sha256, timingSafeEqual } from "../lib/crypto";
import { HttpError, tooMany } from "../lib/http";
import { first, run } from "./rows";

/**
 * Where verification codes come from. WorkOS AuthKit has no phone sign-in,
 * so Chatbox runs its own: Twilio Verify in production, the console in
 * development. Add a provider by implementing this interface.
 */
export interface OtpProvider {
  /** Send a code. Returns the code only when the server generated it (console). */
  start(phone: string): Promise<{ devCode?: string }>;
  check(phone: string, code: string): Promise<boolean>;
}

const CODE_TTL_MS = 10 * 60_000;
const MAX_CHECKS = 5;

/** Codes generated here, stored hashed, and printed to the Worker log. */
class ConsoleProvider implements OtpProvider {
  constructor(private readonly env: Env) {}

  async start(phone: string) {
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, "0");
    await storeCode(this.env, phone, code);
    console.log(`[otp] code for ${phone}: ${code}`);
    return { devCode: code };
  }

  check(phone: string, code: string) {
    return checkStoredCode(this.env, phone, code);
  }
}

class TwilioVerifyProvider implements OtpProvider {
  constructor(private readonly env: Env) {}

  private async call(path: string, form: Record<string, string>) {
    const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_VERIFY_SERVICE_SID: service } = this.env;
    if (!sid || !token || !service) {
      throw new HttpError(500, "otp_not_configured", "SMS sign-in isn't configured on this server.");
    }
    return fetch(`https://verify.twilio.com/v2/Services/${service}/${path}`, {
      method: "POST",
      headers: {
        authorization: `Basic ${btoa(`${sid}:${token}`)}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(form),
    });
  }

  async start(phone: string) {
    const response = await this.call("Verifications", { To: phone, Channel: "sms" });
    if (!response.ok) {
      console.warn("twilio verify start failed", response.status, await response.text());
      throw new HttpError(502, "sms_failed", "We couldn't send a code to that number.");
    }
    return {};
  }

  async check(phone: string, code: string) {
    const response = await this.call("VerificationCheck", { To: phone, Code: code });
    if (response.status === 404) return false; // expired or already used
    if (!response.ok) {
      console.warn("twilio verify check failed", response.status, await response.text());
      throw new HttpError(502, "sms_failed", "We couldn't check that code. Try again.");
    }
    const body = (await response.json()) as { status?: string };
    return body.status === "approved";
  }
}

async function storeCode(env: Env, phone: string, code: string) {
  await run(
    env.DB,
    `INSERT INTO otp_codes (phone, code_hash, attempts, expires_at) VALUES (?, ?, 0, ?)
     ON CONFLICT(phone) DO UPDATE SET code_hash = excluded.code_hash, attempts = 0, expires_at = excluded.expires_at`,
    phone,
    await sha256(`${phone}:${code}`),
    new Date(Date.now() + CODE_TTL_MS).toISOString(),
  );
}

async function checkStoredCode(env: Env, phone: string, code: string): Promise<boolean> {
  // Count the attempt and read the code in one statement, so parallel guesses can't share a check.
  const row = await first<{ code_hash: string }>(
    env.DB,
    "UPDATE otp_codes SET attempts = attempts + 1 WHERE phone = ? AND attempts < ? AND expires_at > ? RETURNING code_hash",
    phone,
    MAX_CHECKS,
    new Date().toISOString(),
  );
  if (!row) return false;
  if (!timingSafeEqual(row.code_hash, await sha256(`${phone}:${code}`))) return false;
  await run(env.DB, "DELETE FROM otp_codes WHERE phone = ?", phone);
  return true;
}

const FAILURES_PER_PHONE = 10; // per 15 minutes
const FAILURES_PER_IP = 50; // per hour

/** Throws 429 after too many wrong codes for a number, or from an address. */
export async function limitOtpGuesses(env: Env, phone: string, ip: string | null): Promise<void> {
  const quarterHourAgo = new Date(Date.now() - 15 * 60_000).toISOString();
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  const [byPhone, byIp] = await Promise.all([
    first<{ n: number }>(env.DB, "SELECT COUNT(*) AS n FROM otp_failures WHERE phone = ? AND created_at > ?", phone, quarterHourAgo),
    ip ? first<{ n: number }>(env.DB, "SELECT COUNT(*) AS n FROM otp_failures WHERE ip = ? AND created_at > ?", ip, hourAgo) : null,
  ]);
  if ((byPhone?.n ?? 0) >= FAILURES_PER_PHONE || (byIp?.n ?? 0) >= FAILURES_PER_IP) {
    throw tooMany("Too many wrong codes. Wait a few minutes and request a new one.");
  }
}

export async function recordOtpFailure(env: Env, phone: string, ip: string | null): Promise<void> {
  await run(env.DB, "INSERT INTO otp_failures (phone, ip, created_at) VALUES (?, ?, ?)", phone, ip, new Date().toISOString());
  await run(env.DB, "DELETE FROM otp_failures WHERE created_at < ?", new Date(Date.now() - 86_400_000).toISOString());
}

/** "+15555550100:123456,+15555550101:654321": fixed codes for App Review and QA. */
export function testNumbers(env: Env): Map<string, string> {
  const map = new Map<string, string>();
  for (const pair of (env.OTP_TEST_NUMBERS ?? "").split(",")) {
    const [phone, code] = pair.split(":").map((s) => s.trim());
    if (phone && code) map.set(phone, code);
  }
  return map;
}

export function otpProvider(env: Env): OtpProvider {
  return env.OTP_PROVIDER === "twilio" ? new TwilioVerifyProvider(env) : new ConsoleProvider(env);
}

const PER_PHONE_PER_HOUR = 5;
const PER_IP_PER_HOUR = 20;
const RESEND_AFTER_S = 30;

/** Throws 429 when a number or an address asks for codes too often. Returns the resend delay. */
export async function rateLimitOtp(env: Env, phone: string, ip: string | null): Promise<number> {
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  const [byPhone, byIp, last] = await Promise.all([
    first<{ n: number }>(env.DB, "SELECT COUNT(*) AS n FROM otp_requests WHERE phone = ? AND created_at > ?", phone, hourAgo),
    ip
      ? first<{ n: number }>(env.DB, "SELECT COUNT(*) AS n FROM otp_requests WHERE ip = ? AND created_at > ?", ip, hourAgo)
      : null,
    first<{ created_at: string }>(
      env.DB,
      "SELECT created_at FROM otp_requests WHERE phone = ? ORDER BY created_at DESC LIMIT 1",
      phone,
    ),
  ]);
  if (last && Date.now() - Date.parse(last.created_at) < RESEND_AFTER_S * 1000) {
    throw tooMany("Wait a moment before asking for another code.");
  }
  if ((byPhone?.n ?? 0) >= PER_PHONE_PER_HOUR || (byIp?.n ?? 0) >= PER_IP_PER_HOUR) {
    throw tooMany("Too many codes requested. Try again in an hour.");
  }
  await run(env.DB, "INSERT INTO otp_requests (phone, ip, created_at) VALUES (?, ?, ?)", phone, ip, new Date().toISOString());
  await run(env.DB, "DELETE FROM otp_requests WHERE created_at < ?", new Date(Date.now() - 86_400_000).toISOString());
  return RESEND_AFTER_S;
}
