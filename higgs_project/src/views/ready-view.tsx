import { motion } from "motion/react";
import Folder from "@/components/ui/folder-component";
import { Button } from "@/components/ui/button";
import { TopBar } from "@/components/top-bar";
import type { OcrSettings } from "@/components/settings";
import { container, item, pop } from "@/lib/motion";
import type { FileEntry } from "@/lib/types";

export function ReadyView({
  folder,
  files,
  settings,
  onSettings,
  onStart,
  onCancel,
}: {
  folder: string;
  files: FileEntry[];
  settings: OcrSettings;
  onSettings: (s: OcrSettings) => void;
  onStart: () => void;
  onCancel: () => void;
}) {
  const pages = files.reduce((n, f) => n + f.pages, 0);
  const mb = (files.reduce((n, f) => n + f.sizeKb, 0) / 1024).toFixed(1);

  return (
    <motion.div className="flex h-full flex-col" variants={container}>
      <TopBar
        caption={
          <>
            {folder}{" "}
            <span className="text-muted-foreground/50">/ {files.length} documents</span>
          </>
        }
        settings={settings}
        onSettings={onSettings}
      />

      <div className="flex flex-1 flex-col items-center justify-center">
        {/* folder + count overlay */}
        <motion.div
          variants={item}
          className="relative"
        >
          <motion.div
            className="h-48 w-52"
            animate={{ y: [0, -5, 0] }}
            transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
          >
            <Folder color="black" size="md" className="scale-[0.60]" />
          </motion.div>
          <motion.div
            variants={pop}
            className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center"
          >
            <p className="text-3xl font-light tabular-nums tracking-tight">{files.length}</p>
            <p className="mt-0.5 text-[9px] uppercase tracking-[0.22em] text-muted-foreground">
              {files.length === 1 ? "file" : "files"}
            </p>
          </motion.div>
        </motion.div>

        <motion.p
          variants={item}
          className="mt-2 text-[10px] tracking-[0.14em] text-muted-foreground/60"
        >
          {pages} pages · {mb} MB
        </motion.p>
      </div>

      <motion.div className="flex gap-2 px-5 pb-5" variants={item}>
        <Button
          variant="ghost"
          onClick={onCancel}
          className="h-8 flex-1 rounded-lg text-xs text-muted-foreground transition-transform hover:bg-white/[0.04] hover:text-foreground active:scale-[0.97]"
        >
          Cancel
        </Button>
        <Button
          onClick={onStart}
          className="h-8 flex-1 rounded-lg text-xs font-medium transition-transform hover:scale-[1.02] active:scale-[0.97]"
        >
          Start
        </Button>
      </motion.div>
    </motion.div>
  );
}
