import { mediaKindFor, type Media, type MediaKind } from "@chatbox/protocol";
import type { DocumentPickerAsset } from "expo-document-picker";
import { File, UploadType } from "expo-file-system";
import type { ImagePickerAsset } from "expo-image-picker";
import { Platform } from "react-native";
import { accessToken, apiFetch, ApiError } from "./api";
import { API_URL } from "./config";

/** A file on the device that is about to be sent. */
export type LocalFile = {
  uri: string;
  name: string;
  mimeType: string;
  kind: MediaKind;
  size?: number;
  width?: number;
  height?: number;
  durationMs?: number;
  waveform?: number[];
  voiceNote?: boolean;
};

const EXTENSION_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  heic: "image/heic",
  webp: "image/webp",
  mp4: "video/mp4",
  mov: "video/quicktime",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  webm: "audio/webm",
  caf: "audio/x-caf",
  aac: "audio/aac",
  pdf: "application/pdf",
  txt: "text/plain",
  zip: "application/zip",
};

export function guessType(name: string, fallback = "application/octet-stream"): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_TYPES[ext] ?? fallback;
}

function nameFrom(uri: string, fallback: string): string {
  const last = decodeURIComponent(uri.split("?")[0]!.split("/").pop() ?? "");
  return last && last.includes(".") ? last : fallback;
}

export function fromPickerAsset(asset: ImagePickerAsset): LocalFile {
  const isVideo = asset.type === "video" || asset.mimeType?.startsWith("video/");
  const name = asset.fileName ?? nameFrom(asset.uri, isVideo ? "video.mp4" : "photo.jpg");
  const mimeType = asset.mimeType ?? guessType(name, isVideo ? "video/mp4" : "image/jpeg");
  return {
    uri: asset.uri,
    name,
    mimeType,
    kind: mediaKindFor(mimeType),
    size: asset.fileSize,
    width: asset.width || undefined,
    height: asset.height || undefined,
    durationMs: pickedDurationMs(asset.duration),
  };
}

function pickedDurationMs(duration: number | null | undefined): number | undefined {
  if (!duration || !Number.isFinite(duration)) return undefined;
  // The web picker reports a <video>'s duration as is, in seconds; elsewhere it is milliseconds.
  return Math.round(Platform.OS === "web" ? duration * 1000 : duration);
}

export function fromDocument(asset: DocumentPickerAsset): LocalFile {
  const mimeType = asset.mimeType ?? guessType(asset.name);
  return { uri: asset.uri, name: asset.name, mimeType, kind: mediaKindFor(mimeType), size: asset.size };
}

function headersFor(file: LocalFile, token: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": file.mimeType,
    "x-filename": encodeURIComponent(file.name),
  };
  if (token) headers.authorization = `Bearer ${token}`;
  if (file.width) headers["x-width"] = String(Math.round(file.width));
  if (file.height) headers["x-height"] = String(Math.round(file.height));
  if (file.durationMs) headers["x-duration-ms"] = String(Math.round(file.durationMs));
  if (file.voiceNote) headers["x-voice-note"] = "1";
  if (file.waveform?.length) headers["x-waveform"] = file.waveform.map((n) => n.toFixed(2)).join(",");
  return headers;
}

/** Uploads the file's bytes to `POST /v1/media`. */
export async function uploadFile(file: LocalFile): Promise<Media> {
  if (Platform.OS === "web") {
    const blob = await (await fetch(file.uri)).blob();
    const { authorization: _auth, ...headers } = headersFor(file, null);
    const response = await apiFetch("/v1/media", { method: "POST", headers, body: blob });
    if (!response.ok) throw new ApiError(response.status, "upload_failed", "The upload failed.");
    return (await response.json()) as Media;
  }

  const upload = async (token: string | null) =>
    new File(file.uri).upload(`${API_URL}/v1/media`, {
      httpMethod: "POST",
      uploadType: UploadType.BINARY_CONTENT,
      mimeType: file.mimeType,
      headers: headersFor(file, token),
    });
  let result = await upload(await accessToken());
  if (result.status === 401) result = await upload(await accessToken(true));
  if (result.status < 200 || result.status >= 300) {
    let message = "The upload failed.";
    try {
      message = (JSON.parse(result.body) as { error?: { message?: string } }).error?.message ?? message;
    } catch {}
    throw new ApiError(result.status, "upload_failed", message);
  }
  return JSON.parse(result.body) as Media;
}
