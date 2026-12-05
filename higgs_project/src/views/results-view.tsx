import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, Download, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TopBar } from "@/components/top-bar";
import type { OcrSettings } from "@/components/settings";
import { container, item, itemSoft, list } from "@/lib/motion";
import { exportBulk } from "@/lib/bridge";
import type { DocResult } from "@/lib/types";

function ResultRow({ result }: { result: DocResult }) {
  const [open, setOpen] = useState(false);
  return (
    <motion.div
      variants={itemSoft}
      className="border-b border-white/[0.04] last:border-b-0"
    >
      <button
        onClick={() => setOpen((o) => !o)}
        className="group flex w-full items-center gap-2.5 px-4 py-2.5 text-left transition-colors hover:bg-white/[0.03]"
      >
        <FileText className="size-3.5 shrink-0 text-muted-foreground/50" strokeWidth={1.5} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs text-foreground/90">{result.file.name}</p>
          <p className="mt-0.5 font-mono text-[9px] tabular-nums text-muted-foreground/50">
            {result.file.pages}p · {result.tokens.toLocaleString()} tok · {result.seconds.toFixed(1)}s
          </p>
        </div>
        <Check className="size-3 shrink-0 text-emerald-400/80" strokeWidth={2} />
        <motion.span animate={{ rotate: open ? 180 : 0 }} transition={{ duration: 0.2 }}>
          <ChevronDown className="size-3 shrink-0 text-muted-foreground/40" strokeWidth={1.5} />
        </motion.span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <pre className="selectable mx-4 mb-3 max-h-44 overflow-y-auto rounded-lg bg-black/30 p-3 font-mono text-[9px] leading-relaxed whitespace-pre-wrap text-white/55">
              {result.markdown}
            </pre>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

type BulkState = "idle" | "busy" | "done";

export function ResultsView({
  results,
  settings,
  onSettings,
  onNewBatch,
}: {
  results: DocResult[];
  settings: OcrSettings;
  onSettings: (s: OcrSettings) => void;
  onNewBatch: () => void;
}) {
  const [bulk, setBulk] = useState<BulkState>("idle");
  const tokens = results.reduce((n, r) => n + r.tokens, 0);

  const downloadBulk = async () => {
    if (bulk !== "idle") return;
    setBulk("busy");
    const started = Date.now();
    const path = await exportBulk(results);
    const minBusy = Math.max(0, 500 - (Date.now() - started));
    setTimeout(() => setBulk(path ? "done" : "idle"), minBusy);
    if (path) setTimeout(() => setBulk("idle"), minBusy + 3000);
  };

  return (
    <motion.div className="flex h-full flex-col" variants={container}>
      <TopBar
        caption={
          <>
            complete{" "}
            <span className="text-muted-foreground/50">
              · {results.length} documents · {tokens.toLocaleString()} tokens
            </span>
          </>
        }
        settings={settings}
        onSettings={onSettings}
      />

      <motion.div className="mt-1 min-h-0 flex-1 overflow-y-auto" variants={list}>
        {results.map((r) => (
          <ResultRow key={r.file.path} result={r} />
        ))}
      </motion.div>

      <motion.div className="flex flex-col gap-2 px-5 pt-3 pb-4" variants={item}>
        <Button
          onClick={downloadBulk}
          className="relative h-8 overflow-hidden rounded-lg text-xs font-medium transition-transform active:scale-[0.97]"
        >
          <span className="flex w-full items-center justify-center gap-1.5">
            <AnimatePresence mode="wait" initial={false}>
              {bulk === "idle" && (
                <motion.span
                  key="idle"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  className="flex items-center gap-1.5"
                >
                  <Download className="size-3" />
                  Download all
                </motion.span>
              )}
              {bulk === "busy" && (
                <motion.span
                  key="busy"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  className="flex items-center gap-1.5"
                >
                  Exporting
                  <motion.span
                    animate={{ opacity: [0.2, 1, 0.2] }}
                    transition={{ duration: 0.9, repeat: Infinity }}
                  >
                    …
                  </motion.span>
                </motion.span>
              )}
              {bulk === "done" && (
                <motion.span
                  key="done"
                  initial={{ opacity: 0, scale: 0.85 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  className="flex items-center gap-1.5"
                >
                  <Check className="size-3.5" />
                  Saved
                </motion.span>
              )}
            </AnimatePresence>
          </span>
        </Button>

        <Button
          variant="ghost"
          onClick={onNewBatch}
          className="h-7 rounded-lg text-[11px] text-muted-foreground transition-transform hover:bg-white/[0.04] hover:text-foreground active:scale-[0.97]"
        >
          New batch
        </Button>
      </motion.div>
    </motion.div>
  );
}
