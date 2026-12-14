import { File, Paths } from "expo-file-system";
import type { WidgetData } from "./data";

/** The Android widget renders in a headless task, so it reads its data from a file. */
const file = () => new File(Paths.document, "widget.json");

export async function saveWidgetData(data: WidgetData): Promise<void> {
  const target = file();
  if (!target.exists) target.create();
  target.write(JSON.stringify(data));
}

export async function loadWidgetData(): Promise<WidgetData | null> {
  try {
    const source = file();
    if (!source.exists) return null;
    return JSON.parse(await source.text()) as WidgetData;
  } catch {
    return null;
  }
}
