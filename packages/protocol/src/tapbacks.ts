/** The standard tapbacks, in the order the reaction bar shows them. */
export const TAPBACKS = ["love", "like", "dislike", "laugh", "emphasize", "question"] as const;
export type Tapback = (typeof TAPBACKS)[number];

export const TAPBACK_EMOJI: Record<Tapback, string> = {
  love: "❤️",
  like: "👍",
  dislike: "👎",
  laugh: "😂",
  emphasize: "‼️",
  question: "❓",
};

const PAST_TENSE: Record<Tapback, string> = {
  love: "Loved",
  like: "Liked",
  dislike: "Disliked",
  laugh: "Laughed at",
  emphasize: "Emphasized",
  question: "Questioned",
};

export function isTapback(value: string): value is Tapback {
  return (TAPBACKS as readonly string[]).includes(value);
}

/**
 * Resolve what a client or agent sent as a reaction: a tapback name, a
 * tapback's own emoji (👍 is "like"), or any other single emoji.
 */
export function parseReaction(input: string): { type: Tapback | "emoji"; emoji: string | null } {
  const value = input.trim();
  const lower = value.toLowerCase();
  if (isTapback(lower)) return { type: lower, emoji: null };
  for (const [name, emoji] of Object.entries(TAPBACK_EMOJI)) {
    if (value === emoji || value === emoji.replace("️", "")) {
      return { type: name as Tapback, emoji: null };
    }
  }
  return { type: "emoji", emoji: value };
}

/** "Loved “See you at 7”": the text form a reaction takes in a transcript. */
export function describeReaction(
  reaction: { type: Tapback | "emoji"; emoji: string | null },
  quotedText: string | null,
  removed = false,
): string {
  const quote = quotedText ? `“${quotedText.length > 80 ? quotedText.slice(0, 79) + "…" : quotedText}”` : "a message";
  if (reaction.type === "emoji") {
    return removed ? `Removed ${reaction.emoji} from ${quote}` : `Reacted ${reaction.emoji} to ${quote}`;
  }
  if (removed) return `Removed a ${reaction.type} from ${quote}`;
  return `${PAST_TENSE[reaction.type]} ${quote}`;
}

export function reactionEmoji(reaction: { type: Tapback | "emoji"; emoji: string | null }): string {
  return reaction.type === "emoji" ? (reaction.emoji ?? "") : TAPBACK_EMOJI[reaction.type];
}
