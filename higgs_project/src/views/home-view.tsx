import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { container, item, line } from "@/lib/motion";
import {
  basename,
  isTauri,
  pickFolder,
  scanPaths,
  subscribeDroppedPaths,
} from "@/lib/bridge";
import { filesFromDrop, filesFromInput, folderLabelFor } from "@/lib/files";
import { SUPPORTED_EXTS, type FileEntry } from "@/lib/types";

export function HomeView({
  onFiles,
}: {
  onFiles: (files: FileEntry[], label: string) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [rejects, setRejects] = useState(0);
  const depth = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadPaths = async (paths: string[]) => {
    setDragging(false);
    setScanning(true);
    setRejects(0);
    try {
      const entries = await scanPaths(paths);
      if (entries.length > 0) onFiles(entries, basename(paths[0]));
      else setRejects((n) => n + 1);
    } catch {
      setRejects((n) => n + 1);
    } finally {
      setScanning(false);
    }
  };

  const loadBrowserFiles = (files: FileEntry[]) => {
    if (files.length > 0) onFiles(files, folderLabelFor(files));
    else setRejects((n) => n + 1);
  };

  // OS-level drag & drop when running natively
  useEffect(() => subscribeDroppedPaths((paths) => void loadPaths(paths)), []);

  const selectFolder = async () => {
    if (isTauri) {
      const dir = await pickFolder();
      if (dir) void loadPaths([dir]);
    } else {
      inputRef.current?.click();
    }
  };

  return (
    <motion.div
      className="relative flex h-full flex-col"
      variants={container}
      onDragEnter={(e) => {
        if (isTauri) return; // native drag-drop handles it
        e.preventDefault();
        depth.current += 1;
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (isTauri) return;
        e.preventDefault();
        depth.current -= 1;
        if (depth.current <= 0) setDragging(false);
      }}
      onDragOver={(e) => {
        if (isTauri) return;
        e.preventDefault();
      }}
      onDrop={async (e) => {
        if (isTauri) return;
        e.preventDefault();
        depth.current = 0;
        setDragging(false);
        loadBrowserFiles(await filesFromDrop(e.dataTransfer));
      }}
    >
      {/* folder-picker input (browser fallback only) */}
      <input
        ref={(el) => {
          inputRef.current = el;
          el?.setAttribute("webkitdirectory", "");
          el?.setAttribute("directory", "");
        }}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (!e.target.files) return;
          loadBrowserFiles(filesFromInput(e.target.files));
          e.target.value = "";
        }}
      />

      {/* drop halo */}
      <AnimatePresence>
        {dragging && (
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.02 }}
            transition={{ duration: 0.2 }}
            className="pointer-events-none absolute inset-3 rounded-2xl border border-dashed border-white/25 bg-white/[0.02]"
          />
        )}
      </AnimatePresence>

      <div className="flex flex-1 flex-col items-center justify-center px-6">
        <motion.div variants={item} className="flex flex-col items-center gap-3.5">
          <motion.h1
            className="text-xl font-light tracking-tight text-foreground"
            animate={{ y: [0, -3, 0] }}
            transition={{ duration: 4.5, repeat: Infinity, ease: "easeInOut" }}
          >
            {dragging ? "Release to load" : "Drag & Drop"}
          </motion.h1>
          <motion.div variants={line} className="h-px w-9 bg-white/15" />
          <motion.p
            variants={item}
            className="text-[9px] uppercase tracking-[0.18em] text-muted-foreground/60"
          >
            {SUPPORTED_EXTS.join(" · ")}
          </motion.p>
        </motion.div>

        <motion.button
          variants={item}
          onClick={selectFolder}
          className="mt-6 text-xs text-muted-foreground transition-colors hover:text-foreground"
          whileTap={{ scale: 0.96 }}
        >
          or browse for a folder
        </motion.button>

        <div className="mt-4 h-4">
          <AnimatePresence mode="wait">
            {scanning && (
              <motion.p
                key="scanning"
                initial={{ opacity: 0 }}
                animate={{ opacity: [0.4, 1, 0.4] }}
                exit={{ opacity: 0 }}
                transition={{ opacity: { duration: 1.1, repeat: Infinity } }}
                className="text-[10px] tracking-[0.14em] text-muted-foreground"
              >
                Reading folder…
              </motion.p>
            )}
            {rejects > 0 && !scanning && (
              <motion.p
                key={`reject-${rejects}`}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0, x: [0, -6, 6, -4, 4, 0] }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.35 }}
                className="text-[10px] text-destructive/90"
              >
                No supported documents found
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </div>
    </motion.div>
  );
}
