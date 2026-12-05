import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as dialogOpen, save as dialogSave } from "@tauri-apps/plugin-dialog";
import { MockOcr } from "./mock-ocr";
import type { DocResult, FileEntry, LogLevel } from "./types";
import type { OcrSettings } from "@/components/settings";

export const isTauri = "__TAURI_INTERNALS__" in window;

export type OcrHandlers = {
  onLog: (line: { level: LogLevel; text: string }) => void;
  onProgress: (done: number, total: number, etaSec: number, rateTokS: number) => void;
  onFileDone: (result: DocResult) => void;
  onDone: (results: DocResult[], elapsedSec: number) => void;
  onCancelled: () => void;
  onError: (message: string) => void;
};

export const basename = (p: string) => p.split("/").filter(Boolean).pop() ?? p;

/* ---------- folder pick & scan ---------- */

export async function pickFolder(): Promise<string | null> {
  if (!isTauri) return null;
  const picked = await dialogOpen({ directory: true, multiple: false });
  return typeof picked === "string" ? picked : null;
}

export async function scanPaths(paths: string[]): Promise<FileEntry[]> {
  const entries = await invoke<FileEntry[]>("scan_paths", { paths });
  return entries;
}

/** OS-level drag & drop (Tauri intercepts HTML5 drops when running natively). */
export function subscribeDroppedPaths(cb: (paths: string[]) => void): () => void {
  if (!isTauri) return () => {};
  let unlisten: (() => void) | null = null;
  let cancelled = false;
  getCurrentWebview()
    .onDragDropEvent((event) => {
      if (event.payload.type === "enter" || event.payload.type === "drop") {
        if (event.payload.paths.length > 0 && event.payload.type === "drop") cb(event.payload.paths);
      }
    })
    .then((u) => {
      if (cancelled) u();
      else unlisten = u;
    });
  return () => {
    cancelled = true;
    unlisten?.();
  };
}

/* ---------- run control ---------- */

let activeMock: MockOcr | null = null;

export async function startOcr(
  files: FileEntry[],
  settings: OcrSettings,
  h: OcrHandlers,
): Promise<() => void> {
  if (!isTauri) {
    const engine = new MockOcr({
      onLog: h.onLog,
      onProgress: h.onProgress,
      onFileDone: h.onFileDone,
      onDone: h.onDone,
      onCancelled: h.onCancelled,
    });
    activeMock = engine;
    engine.run(files);
    return () => {
      activeMock = null;
    };
  }

  const unlisten = await listen<Record<string, unknown>>("ocr-event", (event) => {
    const v = event.payload;
    switch (v.type) {
      case "log":
        h.onLog({ level: (v.level as LogLevel) ?? "info", text: String(v.text ?? "") });
        break;
      case "progress":
        h.onProgress(
          Number(v.done ?? 0),
          Number(v.total ?? 0),
          Number(v.eta ?? 0),
          Number(v.rate ?? 0),
        );
        break;
      case "file":
        h.onFileDone(v.result as DocResult);
        break;
      case "done":
        h.onDone((v.results as DocResult[]) ?? [], Number(v.elapsed ?? 0));
        break;
      case "cancelled":
        h.onCancelled();
        break;
      case "error":
        h.onError(String(v.message ?? "unknown worker error"));
        break;
    }
  });

  await invoke("start_ocr", { files, settings });
  return unlisten;
}

export async function ocrPause() {
  if (!isTauri) activeMock?.pause();
  else await invoke("ocr_control", { cmd: "pause" });
}

export async function ocrResume() {
  if (!isTauri) activeMock?.resume();
  else await invoke("ocr_control", { cmd: "resume" });
}

export async function ocrCancel() {
  if (!isTauri) activeMock?.cancel();
  else await invoke("ocr_control", { cmd: "cancel" });
}

/* ---------- export ---------- */

export async function exportBulk(docs: DocResult[]): Promise<string | null> {
  if (!isTauri) return null;
  const path = await dialogSave({
    defaultPath: "higgs_export.zip",
    filters: [{ name: "Zip archive", extensions: ["zip"] }],
  });
  if (!path) return null;
  return invoke<string>("export_zip", {
    path,
    docs: docs.map((d) => ({
      name: d.file.name,
      markdown: d.markdown,
      tokens: d.tokens,
    })),
  });
}
