export type FileEntry = {
  name: string;
  path: string;
  sizeKb: number;
  pages: number;
};

export type DocResult = {
  file: FileEntry;
  tokens: number;
  seconds: number;
  markdown: string;
};

export type LogLevel = "sys" | "info" | "ok" | "warn" | "err";

export type LogLine = {
  id: number;
  time: string;
  level: LogLevel;
  text: string;
};

export const SUPPORTED_EXTS = [
  "pdf",
  "png",
  "jpg",
  "jpeg",
  "tif",
  "tiff",
  "bmp",
  "webp",
] as const;

export const isSupported = (name: string): boolean => {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return (SUPPORTED_EXTS as readonly string[]).includes(ext);
};

export const formatEta = (sec: number): string => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m ${String(r).padStart(2, "0")}s`;
  if (m > 0) return `${m}m ${String(r).padStart(2, "0")}s`;
  return `${r}s`;
};
