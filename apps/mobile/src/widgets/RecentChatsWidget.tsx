import { FlexWidget, TextWidget } from "react-native-android-widget";
import type { WidgetData } from "./data";

const BLUE = "#0A84FF";
const PURPLE = "#5E5CE6";

/** Android home screen widget: unread count and the latest conversations. */
export function RecentChatsWidget({ data, height }: { data: WidgetData | null; height?: number }) {
  const rows = Math.max(1, Math.min(4, Math.floor(((height ?? 160) - 44) / 46)));
  const chats = data?.chats.slice(0, rows) ?? [];
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{
        height: "match_parent",
        width: "match_parent",
        backgroundColor: "#1C1C1E",
        borderRadius: 22,
        padding: 12,
        flexDirection: "column",
      }}
    >
      <FlexWidget style={{ flexDirection: "row", alignItems: "center", width: "match_parent", marginBottom: 6 }}>
        <TextWidget text="Messages" style={{ fontSize: 15, fontWeight: "700", color: "#FFFFFF" }} />
        <FlexWidget style={{ flex: 1 }} />
        {data && data.unread > 0 ? (
          <FlexWidget style={{ backgroundColor: BLUE, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 1 }}>
            <TextWidget
              text={data.unread > 99 ? "99+" : String(data.unread)}
              style={{ fontSize: 12, fontWeight: "700", color: "#FFFFFF" }}
            />
          </FlexWidget>
        ) : null}
      </FlexWidget>
      {chats.length === 0 ? (
        <FlexWidget style={{ flex: 1, justifyContent: "center", alignItems: "center", width: "match_parent" }}>
          <TextWidget text="No conversations yet" style={{ fontSize: 13, color: "#8E8E93" }} />
        </FlexWidget>
      ) : (
        chats.map((chat) => (
          <FlexWidget
            key={chat.id}
            clickAction="OPEN_URI"
            clickActionData={{ uri: `chatbox://chat/${chat.id}` }}
            style={{ flexDirection: "row", alignItems: "center", width: "match_parent", paddingVertical: 4 }}
          >
            <FlexWidget
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundGradient: {
                  from: chat.agent ? "#7D7AFF" : "#A5ABB9",
                  to: chat.agent ? PURPLE : "#858994",
                  orientation: "TOP_BOTTOM",
                },
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <TextWidget text={chat.initials} style={{ fontSize: 14, fontWeight: "600", color: "#FFFFFF" }} />
            </FlexWidget>
            <FlexWidget style={{ flex: 1, flexDirection: "column", marginLeft: 10 }}>
              <FlexWidget style={{ flexDirection: "row", width: "match_parent", alignItems: "center" }}>
                <FlexWidget style={{ flex: 1 }}>
                  <TextWidget
                    text={chat.title}
                    maxLines={1}
                    truncate="END"
                    style={{ fontSize: 14, fontWeight: chat.unread ? "700" : "600", color: "#FFFFFF" }}
                  />
                </FlexWidget>
                <TextWidget text={chat.time} style={{ fontSize: 11, color: "#8E8E93", marginLeft: 6 }} />
              </FlexWidget>
              <TextWidget
                text={chat.preview}
                maxLines={1}
                truncate="END"
                style={{ fontSize: 13, color: chat.unread ? "#FFFFFF" : "#8E8E93" }}
              />
            </FlexWidget>
            {chat.unread ? (
              <FlexWidget style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: BLUE, marginLeft: 8 }} />
            ) : null}
          </FlexWidget>
        ))
      )}
    </FlexWidget>
  );
}
