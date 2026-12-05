import type { DocResult, FileEntry, LogLine } from "./types";

export type OcrHandlers = {
  onLog: (line: Omit<LogLine, "id" | "time">) => void;
  onProgress: (done: number, total: number, etaSec: number, rateTokS: number) => void;
  onFileDone: (result: DocResult) => void;
  onDone: (results: DocResult[], elapsedSec: number) => void;
  onCancelled: () => void;
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const rand = (min: number, max: number) => min + Math.random() * (max - min);

/** Mock markdown preview shown in the results browser (and ?demo= stages). */
const previewFor = (file: FileEntry, tokens: number): string => {
  const title = file.name.replace(/\.[^.]+$/, "");
  return [
    `# ${title}`,
    "",
    `> GrimOCR-01 · ${file.pages} page${file.pages > 1 ? "s" : ""} · ${tokens.toLocaleString()} tokens`,
    "",
    "## Summary",
    "",
    "The scanned page was segmented into reading-order blocks and transcribed",
    "in a single pass. Tables were emitted as HTML, formulas as LaTeX.",
    "",
    "## Body",
    "",
    "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod",
    "tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim",
    "veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip.",
    "",
    "| Block | Type | Conf |",
    "| ----- | ---- | ---- |",
    ...Array.from(
      { length: Math.min(4, file.pages) },
      (_, i) => `| ${i + 1} | ${["text", "table", "formula", "figure"][i % 4]} | ${(rand(0.9, 0.99)).toFixed(2)} |`,
    ),
  ].join("\n");
};

export const makePreview = previewFor;

/** Static sample data for the `?demo=<stage>` UI previews. */
export const demoFiles = (count = 6): FileEntry[] =>
  Array.from({ length: count }, (_, i) => ({
    name: `document_${String(i + 1).padStart(2, "0")}.${i % 3 === 0 ? "pdf" : "png"}`,
    path: `scan_batch/document_${String(i + 1).padStart(2, "0")}.${i % 3 === 0 ? "pdf" : "png"}`,
    sizeKb: 320 + i * 87,
    pages: 2 + (i % 4),
  }));

/**
 * UI-only stand-in for the GrimOCR-01 pipeline. Walks the queued files page by
 * page, emitting console lines, progress + ETA, and per-document results.
 */
export class MockOcr {
  private paused = false;
  private cancelled = false;
  private release: (() => void) | null = null;

  constructor(private h: OcrHandlers) {}

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.h.onLog({ level: "sys", text: "paused by user" });
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.h.onLog({ level: "sys", text: "resumed" });
    this.release?.();
  }

  cancel() {
    this.cancelled = true;
    this.release?.();
  }

  private async tick() {
    while (this.paused && !this.cancelled) await sleep(90);
  }

  async run(files: FileEntry[]) {
    const pagesTotal = files.reduce((n, f) => n + f.pages, 0);
    let pagesDone = 0;
    const results: DocResult[] = [];
    const t0 = Date.now();

    this.h.onLog({ level: "sys", text: `higgs agent v0.1.0 — ${files.length} documents queued` });
    this.h.onLog({ level: "info", text: "loading GrimOCR-01 (0.85B, bf16) …" });
    await this.guard(sleep(rand(500, 900)));
    this.h.onLog({ level: "ok", text: `model ready in ${rand(0.9, 1.6).toFixed(1)}s — vLLM 0.22.1` });
    if (this.cancelled) return this.abort();

    for (const file of files) {
      await this.tick();
      if (this.cancelled) return this.abort();

      const fileStart = Date.now();
      let tokens = 0;

      for (let p = 1; p <= file.pages; p++) {
        await this.tick();
        if (this.cancelled) return this.abort();

        this.h.onLog({ level: "info", text: `page ${String(pagesDone + 1).padStart(3, "0")}/${pagesTotal} — ${file.name}${file.pages > 1 ? ` [${p}/${file.pages}]` : ""}` });
        await this.guard(sleep(rand(220, 520)));

        // occasional low-confidence retry
        if (Math.random() < 0.12) {
          this.h.onLog({ level: "warn", text: `low confidence on ${file.name} — retrying page` });
          await this.guard(sleep(rand(300, 550)));
          if (this.cancelled) return this.abort();
          this.h.onLog({ level: "ok", text: `retry ok — conf ${rand(0.82, 0.94).toFixed(2)}` });
        }

        const pageTokens = Math.round(rand(280, 900));
        tokens += pageTokens;
        pagesDone += 1;

        const elapsed = (Date.now() - t0) / 1000;
        const eta = pagesDone > 0 ? (elapsed / pagesDone) * (pagesTotal - pagesDone) : 0;
        const rate = elapsed > 0 ? Math.round((pagesDone * 650) / elapsed) : 0; // mock tok/s
        this.h.onProgress(pagesDone, pagesTotal, eta, rate);
      }

      const seconds = (Date.now() - fileStart) / 1000;
      const result: DocResult = {
        file,
        tokens,
        seconds,
        markdown: previewFor(file, tokens),
      };
      results.push(result);
      this.h.onFileDone(result);
      this.h.onLog({
        level: "ok",
        text: `${file.name} → markdown (${seconds.toFixed(1)}s, ${tokens.toLocaleString()} tok)`,
      });
    }

    const elapsed = (Date.now() - t0) / 1000;
    this.h.onLog({ level: "sys", text: `run complete — ${files.length} documents in ${elapsed.toFixed(1)}s` });
    this.h.onDone(results, elapsed);
  }

  /** sleep, then hold while paused */
  private async guard(s: Promise<void>) {
    await s;
    while (this.paused && !this.cancelled) await sleep(90);
  }

  private abort() {
    this.h.onLog({ level: "err", text: "run cancelled by user" });
    this.h.onCancelled();
  }
}
