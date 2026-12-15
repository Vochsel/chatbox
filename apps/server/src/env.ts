import type { AgentOutbox } from "./do/agent-outbox";
import type { UserHub } from "./do/user-hub";

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  /** The built website, from apps/site. */
  ASSETS: Fetcher;
  USER_HUB: DurableObjectNamespace<UserHub>;
  AGENT_OUTBOX: DurableObjectNamespace<AgentOutbox>;

  JWT_SECRET: string;
  OTP_PROVIDER: "console" | "twilio";
  DEV_EXPOSE_OTP?: string;
  DEFAULT_COUNTRY?: string;
  OTP_TEST_NUMBERS?: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_VERIFY_SERVICE_SID?: string;
  EXPO_ACCESS_TOKEN?: string;
  /** Overrides the Expo push endpoint (tests). */
  EXPO_PUSH_URL?: string;
  /** Optional: where to POST each new report, e.g. a Slack or Discord incoming webhook. */
  REPORTS_WEBHOOK_URL?: string;
}

/** Who is calling: a signed-in person or an agent with an API key. */
export type Principal =
  /** sessionId: the sign-in session, when the request came with an access token. */
  | { kind: "user"; id: string; sessionId?: string }
  | { kind: "agent"; id: string; ownerId: string };

export type AppEnv = {
  Bindings: Env;
  Variables: { principal: Principal };
};
