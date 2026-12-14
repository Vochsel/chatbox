/** An error response from the Chatbox API: `{"error": {"code", "message"}}`. */
export class ChatboxError extends Error {
  override readonly name = "ChatboxError";
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }

  static async fromResponse(response: Response): Promise<ChatboxError> {
    const text = await response.text().catch(() => "");
    try {
      const body = JSON.parse(text) as { error?: { code?: string; message?: string; details?: unknown } };
      if (body.error) {
        return new ChatboxError(
          response.status,
          body.error.code ?? "unknown_error",
          body.error.message ?? response.statusText,
          body.error.details,
        );
      }
    } catch {
      // Not JSON: fall through.
    }
    return new ChatboxError(response.status, "http_error", text || response.statusText || `HTTP ${response.status}`);
  }
}

/** A webhook whose signature, timestamp or body could not be trusted. */
export class WebhookVerificationError extends Error {
  override readonly name = "WebhookVerificationError";
}
