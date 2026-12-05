import { useEffect, useRef, useState } from "react";
import { animate, motion, useMotionValue } from "motion/react";
import { Pause, Play, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TopBar } from "@/components/top-bar";
import type { OcrSettings } from "@/components/settings";
import { container, item, itemSoft } from "@/lib/motion";
import { formatEta, type LogLine } from "@/lib/types";

const GLYPH: Record<LogLine["level"], { g: string; cls: string }> = {
  sys: { g: "▸", cls: "text-foreground" },
  info: { g: "›", cls: "text-white/50" },
  ok: { g: "✔", cls: "text-emerald-400/90" },
  warn: { g: "⚠", cls: "text-amber-400/90" },
  err: { g: "✕", cls: "text-red-400/90" },
};

/** ticks smoothly toward the target percentage */
function AnimatedPercent({ value }: { value: number }) {
  const mv = useMotionValue(0);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const c = animate(mv.get(), value, {
      duration: 0.5,
      ease: "easeOut",
      onUpdate: (v) => setShown(Math.round(v)),
    });
    return () => c.stop();
  }, [value, mv]);
  return (
    <span className="text-2xl font-light tabular-nums tracking-tight leading-none">
      {shown}
      <span className="text-sm text-muted-foreground">%</span>
    </span>
  );
}

export function ProcessView({
  logs,
  done,
  total,
  etaSec,
  rate,
  paused,
  settings,
  onSettings,
  onTogglePause,
  onCancel,
}: {
  logs: LogLine[];
  done: number;
  total: number;
  etaSec: number;
  rate: number;
  paused: boolean;
  settings: OcrSettings;
  onSettings: (s: OcrSettings) => void;
  onTogglePause: () => void;
  onCancel: () => void;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const idle = done === 0; // engine still loading / first batch pending

  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs.length]);

  return (
    <motion.div className="flex h-full flex-col" variants={container}>
      <TopBar
        caption={
          <>
            {paused ? "Paused" : idle ? "Starting" : "Processing"}{" "}
            <span className="text-muted-foreground/50">
              · {done}/{total} pages
            </span>
          </>
        }
        settings={settings}
        onSettings={onSettings}
      />

      {/* console */}
      <motion.div
        variants={itemSoft}
        className="mx-4 mt-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg bg-black/30"
      >
        <div className="flex items-center justify-between px-3 pt-2 pb-1">
          <span className="font-mono text-[9px] tracking-[0.14em] text-muted-foreground/50">
            ocr://agent
          </span>
          <motion.span
            className={`size-1.5 rounded-full ${paused ? "bg-amber-400" : "bg-emerald-400"}`}
            animate={{ opacity: paused ? 0.4 : [1, 0.25, 1] }}
            transition={
              paused
                ? { duration: 0.2 }
                : { duration: 1.6, repeat: Infinity, ease: "easeInOut" }
            }
          />
        </div>
        <div
          ref={bodyRef}
          className="selectable min-h-0 flex-1 overflow-y-auto px-3 pt-0.5 pb-2 font-mono text-[10px] leading-[1.7]"
        >
          {logs.map((l) => {
            const g = GLYPH[l.level];
            return (
              <motion.div
                key={l.id}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18 }}
                className="flex gap-2"
              >
                <span className="shrink-0 text-white/20">{l.time}</span>
                <span className={`shrink-0 ${g.cls}`}>{g.g}</span>
                <span className="break-all text-white/70">{l.text}</span>
              </motion.div>
            );
          })}
          <div className="flex gap-2">
            <span className="shrink-0 text-white/20"> </span>
            <span className="caret text-white/50">▌</span>
          </div>
        </div>
      </motion.div>

      {/* progress + controls */}
      <motion.div className="space-y-2.5 px-5 pt-3 pb-4" variants={item}>
        <div className="flex items-center gap-3">
          <div className="relative h-[3px] flex-1 overflow-hidden rounded-full bg-white/[0.07]">
            <motion.div
              className={`h-full rounded-full ${idle ? "w-1/3 bg-white/25" : "bg-primary"}`}
              initial={false}
              animate={
                idle
                  ? { x: ["-120%", "360%"] }
                  : { width: `${pct}%` }
              }
              transition={
                idle
                  ? { duration: 1.4, repeat: Infinity, ease: "easeInOut" }
                  : { type: "spring", stiffness: 120, damping: 24 }
              }
            />
          </div>
          <AnimatedPercent value={pct} />
        </div>

        <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-muted-foreground">
          <span>
            {idle ? (
              "preparing engine…"
            ) : (
              <>
                ETA {formatEta(etaSec)}
                {rate > 0 && <span className="text-muted-foreground/50"> · {rate} tok/s</span>}
              </>
            )}
          </span>
          <span className="text-muted-foreground/50">{total} pages</span>
        </div>

        <div className="flex gap-2 pt-0.5">
          <Button
            variant="ghost"
            onClick={onTogglePause}
            className="h-8 flex-1 rounded-lg text-xs text-muted-foreground transition-transform hover:bg-white/[0.04] hover:text-foreground active:scale-[0.97]"
          >
            <span className="flex items-center gap-1.5">
              {paused ? <Play className="size-3" /> : <Pause className="size-3" />}
              {paused ? "Resume" : "Pause"}
            </span>
          </Button>
          <Button
            variant="ghost"
            onClick={onCancel}
            className="h-8 flex-1 rounded-lg text-xs text-red-400/80 transition-transform hover:bg-red-400/[0.08] hover:text-red-300 active:scale-[0.97]"
          >
            <span className="flex items-center gap-1.5">
              <X className="size-3" />
              Cancel
            </span>
          </Button>
        </div>
      </motion.div>
    </motion.div>
  );
}
