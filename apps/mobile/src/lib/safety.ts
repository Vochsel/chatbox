import type { ActorRef, Profile, ReportReason } from "@chatbox/protocol";
import { api } from "./api";
import { chat, loadConversations, loadThread, removeConversation } from "./chat";
import { actionSheet, alert, alertError, confirm } from "./dialogs";
import { createStore } from "./store";

/**
 * Blocking and reporting. Blocking someone hides their messages, typing and
 * notifications from you everywhere, and your direct chat with them; they
 * aren't told. Reports go to whoever runs the Chatbox server.
 */
export const safety = createStore<{ blocked: Profile[]; loaded: boolean }>({ blocked: [], loaded: false });

const same = (a: ActorRef, b: ActorRef) => a.kind === b.kind && a.id === b.id;

export function resetSafety() {
  safety.set({ blocked: [], loaded: false });
}

export async function loadBlocks(): Promise<void> {
  const { blocked } = await api.me.blocks();
  safety.set({ blocked, loaded: true });
}

export function useIsBlocked(ref: ActorRef | undefined): boolean {
  return safety.use((s) => !!ref && s.blocked.some((p) => same(p, ref)));
}

/** Forget what the app holds from someone just blocked. */
function dropLocally(ref: ActorRef) {
  for (const c of Object.values(chat.get().conversations)) {
    if (c.type === "direct" && c.participants.some((p) => same(p, ref))) removeConversation(c.id);
  }
  chat.set((s) => {
    const threads = { ...s.threads };
    for (const [id, thread] of Object.entries(threads)) {
      const messages = thread.messages.filter((m) => !same(m.sender, ref));
      if (messages.length !== thread.messages.length) threads[id] = { ...thread, messages };
    }
    const typing = { ...s.typing };
    for (const [id, who] of Object.entries(typing)) {
      const key = `${ref.kind}:${ref.id}`;
      if (key in who) {
        const { [key]: _gone, ...rest } = who;
        typing[id] = rest;
      }
    }
    return { ...s, threads, typing };
  });
}

export async function block(ref: ActorRef): Promise<void> {
  const { blocked } = await api.me.block(ref);
  safety.set({ blocked, loaded: true });
  dropLocally(ref);
  // Previews and unread counts in the list skip them now.
  void loadConversations().catch(() => {});
}

export async function unblock(ref: ActorRef): Promise<void> {
  const { blocked } = await api.me.unblock(ref.id);
  safety.set({ blocked, loaded: true });
  void loadConversations().catch(() => {});
  for (const [id, thread] of Object.entries(chat.get().threads)) {
    if (thread.loaded) void loadThread(id).catch(() => {});
  }
}

export function confirmBlock(ref: ActorRef, name: string, after?: () => void) {
  confirm(
    `Block ${name}?`,
    "You won't see their messages or get notifications from them. They won't be told.",
    "Block",
    () =>
      void block(ref)
        .then(after)
        .catch((e) => alertError("Couldn't block", e)),
  );
}

export const REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: "spam", label: "Spam or Junk" },
  { value: "harassment", label: "Harassment or Bullying" },
  { value: "inappropriate", label: "Inappropriate Content" },
  { value: "impersonation", label: "Pretending to Be Someone" },
  { value: "other", label: "Something Else" },
];

/**
 * Report a message or a member: pick a reason, then choose whether to
 * block them too.
 */
export function startReport(target: {
  conversationId: string;
  messageId?: string;
  subject: ActorRef;
  name: string;
  /** Called after a report that also blocked, e.g. to leave a direct chat. */
  onBlocked?: () => void;
}) {
  const send = (reason: ReportReason, alsoBlock: boolean) =>
    void api.reports
      .create({
        conversation_id: target.conversationId,
        message_id: target.messageId,
        subject: target.subject,
        reason,
        block: alsoBlock,
      })
      .then(async () => {
        if (alsoBlock) {
          await loadBlocks().catch(() => {});
          dropLocally(target.subject);
          void loadConversations().catch(() => {});
          target.onBlocked?.();
        }
        alert("Thanks for Reporting", alsoBlock ? `${target.name} is blocked.` : undefined);
      })
      .catch((e) => alertError("Couldn't send the report", e));

  actionSheet({
    title: target.messageId ? "Report Message" : `Report ${target.name}`,
    message: "They won't be told who reported them.",
    options: REPORT_REASONS.map((r) => ({
      label: r.label,
      onPress: () => {
        const blocked = safety.get().blocked.some((p) => same(p, target.subject));
        if (blocked) return send(r.value, false);
        alert(`Block ${target.name} too?`, "You won't see their messages or get notifications from them.", [
          { label: "Report and Block", style: "destructive", onPress: () => send(r.value, true) },
          { label: "Report Only", onPress: () => send(r.value, false) },
          { label: "Cancel", style: "cancel" },
        ]);
      },
    })),
  });
}
