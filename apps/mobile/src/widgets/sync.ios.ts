import { ExtensionStorage } from "@bacons/apple-targets";
import { APP_GROUP } from "../lib/config";
import type { WidgetData } from "./data";

const storage = new ExtensionStorage(APP_GROUP);

/** The Swift widget reads this JSON from the shared App Group defaults. */
export async function syncWidgets(data: WidgetData): Promise<void> {
  storage.set("chatbox.widget", JSON.stringify(data));
  ExtensionStorage.reloadWidget();
}

export async function clearWidgets(): Promise<void> {
  storage.remove("chatbox.widget");
  ExtensionStorage.reloadWidget();
}
