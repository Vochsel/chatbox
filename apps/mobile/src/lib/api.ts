import type {
  ActorRef,
  Agent,
  AgentCredentials,
  AgentTrigger,
  Conversation,
  CreateAgentInput,
  CreateConversationInput,
  Media,
  Message,
  MessagePage,
  OtpStartResult,
  OwnedAgent,
  ParticipantInput,
  Profile,
  Report,
  ReportInput,
  SendMessageInput,
  Session,
  UpdateAgentInput,
  UpdateConversationInput,
  User,
} from "@chatbox/protocol";
import { API_URL } from "./config";
import { clearSession, saveSession, session } from "./session";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type RequestOptions = {
  body?: unknown;
  query?: Record<string, string | number | undefined | null>;
  /** Skip auth, for sign-in. */
  anonymous?: boolean;
};

let refreshing: Promise<string | null> | null = null;

/** A valid access token, refreshing it first if it is about to expire. */
export async function accessToken(force = false): Promise<string | null> {
  const state = session.get();
  if (!state.refreshToken) return null;
  if (!force && state.accessToken && state.expiresAt - Date.now() > 60_000) return state.accessToken;
  refreshing ??= refresh().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function refresh(): Promise<string | null> {
  const refreshToken = session.get().refreshToken;
  if (!refreshToken) return null;
  let response: Response;
  try {
    response = await fetch(`${API_URL}/v1/auth/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
  } catch {
    // Offline: keep the old token and let the request fail normally.
    return session.get().accessToken;
  }
  if (response.status === 401 || response.status === 400) {
    await clearSession();
    return null;
  }
  if (!response.ok) return session.get().accessToken;
  const next = (await response.json()) as Session;
  await saveSession(next);
  return next.access_token;
}

async function errorFrom(response: Response): Promise<ApiError> {
  try {
    const body = (await response.json()) as { error?: { code?: string; message?: string } };
    return new ApiError(response.status, body.error?.code ?? "error", body.error?.message ?? response.statusText);
  } catch {
    return new ApiError(response.status, "error", response.statusText || "Request failed");
  }
}

/** Authenticated fetch against the API. Retries once with a fresh token on 401. */
export async function apiFetch(path: string, init: RequestInit & { anonymous?: boolean } = {}): Promise<Response> {
  const send = async (token: string | null) => {
    const headers = new Headers(init.headers);
    if (token) headers.set("authorization", `Bearer ${token}`);
    return fetch(`${API_URL}${path}`, { ...init, headers });
  };
  if (init.anonymous) return send(null);
  let response = await send(await accessToken());
  if (response.status === 401 && session.get().refreshToken) {
    // Only a refused refresh signs you out (refresh() does that); a server
    // hiccup or no signal just fails this request.
    const token = await accessToken(true);
    if (token) response = await send(token);
  }
  return response;
}

export async function request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
  const query = options.query
    ? Object.entries(options.query)
        .filter(([, v]) => v !== undefined && v !== null && v !== "")
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join("&")
    : "";
  let response: Response;
  try {
    response = await apiFetch(`${path}${query ? `?${query}` : ""}`, {
      method,
      anonymous: options.anonymous,
      headers: options.body !== undefined ? { "content-type": "application/json" } : undefined,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, "offline", "You're offline. Check your connection and try again.");
  }
  if (!response.ok) throw await errorFrom(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

type Ok = { ok: true };

export const api = {
  auth: {
    start: (phone: string) => request<OtpStartResult>("POST", "/v1/auth/otp/start", { body: { phone }, anonymous: true }),
    verify: (phone: string, code: string, device_name?: string) =>
      request<Session>("POST", "/v1/auth/otp/verify", { body: { phone, code, device_name }, anonymous: true }),
    logout: (refresh_token: string) =>
      request<Ok>("POST", "/v1/auth/logout", { body: { refresh_token }, anonymous: true }),
  },
  me: {
    get: () => request<User>("GET", "/v1/me"),
    update: (input: { name?: string; avatar_media_id?: string | null }) => request<User>("PATCH", "/v1/me", { body: input }),
    delete: () => request<Ok>("DELETE", "/v1/me"),
    addPushToken: (token: string, platform: "ios" | "android" | "web") =>
      request<Ok>("POST", "/v1/me/push-tokens", { body: { token, platform } }),
    removePushToken: (token: string) => request<Ok>("DELETE", `/v1/me/push-tokens/${encodeURIComponent(token)}`),
    blocks: () => request<{ blocked: Profile[] }>("GET", "/v1/me/blocks"),
    block: (ref: ActorRef) => request<{ blocked: Profile[] }>("POST", "/v1/me/blocks", { body: ref }),
    unblock: (id: string) => request<{ blocked: Profile[] }>("DELETE", `/v1/me/blocks/${id}`),
  },
  reports: {
    create: (input: ReportInput) => request<Report>("POST", "/v1/reports", { body: input }),
  },
  contacts: {
    match: (phones: string[]) =>
      request<{ matches: { input: string; phone: string; user_id: string; name: string | null }[] }>(
        "POST",
        "/v1/contacts/match",
        { body: { phones } },
      ),
  },
  agents: {
    search: (q: string) => request<{ agents: Agent[] }>("GET", "/v1/agents", { query: { q } }),
    mine: () => request<{ agents: OwnedAgent[] }>("GET", "/v1/me/agents"),
    create: (input: CreateAgentInput) =>
      request<{ agent: OwnedAgent; credentials: AgentCredentials }>("POST", "/v1/me/agents", { body: input }),
    update: (id: string, input: UpdateAgentInput) => request<OwnedAgent>("PATCH", `/v1/me/agents/${id}`, { body: input }),
    delete: (id: string) => request<Ok>("DELETE", `/v1/me/agents/${id}`),
    rotate: (id: string) => request<AgentCredentials>("POST", `/v1/me/agents/${id}/rotate`),
    test: (id: string) =>
      request<{ ok: boolean; status: number | null; body: string | null; error?: string; duration_ms: number }>(
        "POST",
        `/v1/me/agents/${id}/test`,
      ),
  },
  conversations: {
    list: () => request<{ conversations: Conversation[] }>("GET", "/v1/conversations"),
    get: (id: string) => request<Conversation>("GET", `/v1/conversations/${id}`),
    create: (input: CreateConversationInput) => request<Conversation>("POST", "/v1/conversations", { body: input }),
    update: (id: string, input: UpdateConversationInput) =>
      request<Conversation>("PATCH", `/v1/conversations/${id}`, { body: input }),
    settings: (id: string, input: { pinned?: boolean; muted_until?: string | null }) =>
      request<Conversation>("PATCH", `/v1/conversations/${id}/settings`, { body: input }),
    hide: (id: string) => request<Ok>("DELETE", `/v1/conversations/${id}`),
    addParticipants: (id: string, participants: ParticipantInput[]) =>
      request<Conversation>("POST", `/v1/conversations/${id}/participants`, { body: { participants } }),
    removeParticipant: (id: string, kind: "user" | "agent", participantId: string) =>
      request<Ok>("DELETE", `/v1/conversations/${id}/participants/${kind}/${participantId}`),
    setAgentTrigger: (id: string, agentId: string, trigger: AgentTrigger | null) =>
      request<Conversation>("PATCH", `/v1/conversations/${id}/participants/agent/${agentId}`, { body: { trigger } }),
    read: (id: string, message_id?: string) =>
      request<Ok>("POST", `/v1/conversations/${id}/read`, { body: message_id ? { message_id } : {} }),
    messages: (id: string, query: { before?: string; after?: string; limit?: number }) =>
      request<MessagePage>("GET", `/v1/conversations/${id}/messages`, { query }),
    send: (id: string, input: SendMessageInput) =>
      request<Message>("POST", `/v1/conversations/${id}/messages`, { body: input }),
  },
  messages: {
    edit: (id: string, text: string) => request<Message>("PATCH", `/v1/messages/${id}`, { body: { text } }),
    unsend: (id: string) => request<Message>("DELETE", `/v1/messages/${id}`),
    react: (id: string, type: string) => request<Message>("POST", `/v1/messages/${id}/reactions`, { body: { type } }),
    unreact: (id: string, type: string) =>
      request<Message>("DELETE", `/v1/messages/${id}/reactions/${encodeURIComponent(type)}`),
  },
  media: {
    get: (id: string) => request<Media>("GET", `/v1/media/${id}`),
  },
  unfurl: (url: string) =>
    request<{
      url: string;
      title: string | null;
      description: string | null;
      image: string | null;
      site_name: string | null;
      icon: string | null;
    }>("GET", "/v1/unfurl", { query: { url } }),
};
