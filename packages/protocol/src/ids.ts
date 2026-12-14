/** Id prefixes, so an id says what it names. */
export const ID_PREFIX = {
  user: "usr",
  agent: "agt",
  conversation: "cnv",
  message: "msg",
  media: "med",
  apiKey: "key",
  session: "ses",
  event: "evt",
  report: "rpt",
} as const;

export function idKind(id: string): keyof typeof ID_PREFIX | null {
  const prefix = id.split("_", 1)[0];
  for (const [kind, p] of Object.entries(ID_PREFIX)) if (p === prefix) return kind as keyof typeof ID_PREFIX;
  return null;
}

/** Find "@handle" mentions in message text. Handles are case-insensitive. */
export function extractHandles(text: string | null | undefined): string[] {
  if (!text) return [];
  const found = new Set<string>();
  for (const match of text.matchAll(/(^|[^\w@])@([a-z0-9][a-z0-9_-]{1,31})/gi)) {
    found.add(match[2]!.toLowerCase());
  }
  return [...found];
}
