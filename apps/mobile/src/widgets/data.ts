import type { Conversation } from "@chatbox/protocol";
import { conversationTitle, initials, listTimestamp, messagePreview, others } from "../lib/format";

/** What the home screen widgets show. Written by the app, read by the widget. */
export type WidgetChat = {
  id: string;
  title: string;
  preview: string;
  time: string;
  unread: number;
  initials: string;
  agent: boolean;
};

export type WidgetData = {
  unread: number;
  chats: WidgetChat[];
  updatedAt: string;
};

export function widgetData(conversations: Conversation[], meId: string | undefined): WidgetData {
  const recent = conversations.slice(0, 6).map((c): WidgetChat => {
    const title = conversationTitle(c, meId);
    const rest = others(c, meId);
    return {
      id: c.id,
      title,
      preview: messagePreview(c.last_message, c, meId) || "No messages yet",
      time: listTimestamp(c.last_message?.created_at ?? c.updated_at),
      unread: c.unread_count,
      initials: initials(title) || "?",
      agent: rest.length === 1 && rest[0]!.kind === "agent",
    };
  });
  return {
    unread: conversations.reduce((sum, c) => sum + c.unread_count, 0),
    chats: recent,
    updatedAt: new Date().toISOString(),
  };
}
