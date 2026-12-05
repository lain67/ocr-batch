import { useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { HomeView } from "@/views/home-view";
import { ReadyView } from "@/views/ready-view";
import { ProcessView } from "@/views/process-view";
import { ResultsView } from "@/views/results-view";
import { demoFiles, makePreview } from "@/lib/mock-ocr";
import {
  isTauri,
  ocrCancel,
  ocrPause,
  ocrResume,
  startOcr,
} from "@/lib/bridge";
import { stageTransition, stageVariants } from "@/lib/motion";
import { DEFAULT_SETTINGS, type OcrSettings } from "@/components/settings";
import type { DocResult, FileEntry, LogLine } from "@/lib/types";

type Stage = "home" | "ready" | "processing" | "results";

let logSeq = 0;
const stamp = () => new Date().toTimeString().slice(0, 8);

export default function App() {
  const [stage, setStage] = useState<Stage>("home");
  const [folder, setFolder] = useState<string>("selection");
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [prog, setProg] = useState({ done: 0, total: 0, eta: 0, rate: 0 });
  const [results, setResults] = useState<DocResult[]>([]);
  const [paused, setPaused] = useState(false);
  const [settings, setSettings] = useState<OcrSettings>(DEFAULT_SETTINGS);
  const unlistenRef = useRef<(() => void) | null>(null);
  const [staticMode, setStaticMode] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("static")) setStaticMode(true);
  }, []);

  // dev preview: ?demo=ready|processing|results jumps straight to a stage with
  // sample data (browser UI preview — no engine is started)
  useEffect(() => {
    if (isTauri) return;
    const demo = new URLSearchParams(window.location.search).get("demo");
    if (!demo) return;
    const files = demoFiles();
    if (demo === "ready") {
      setFiles(files);
      setFolder("scan_batch");
      setStage("ready");
    } else if (demo === "processing") {
      const total = files.reduce((n, f) => n + f.pages, 0);
      setFiles(files);
      setProg({ done: Math.round(total * 0.4), total, eta: 96, rate: 684 });
      const seed: [LogLine["level"], string][] = [
        ["sys", "higgs agent v0.2.0 — 6 documents queued"],
        ["info", "loading GrimOCR-01 (0.85B, bf16) …"],
        ["ok", "model ready in 2.6s — cuda, bf16"],
        ["info", "page 001/19 — document_01.pdf [1/4]"],
        ["ok", "page 001/19 — 641 tok (1.4s)"],
        ["info", "page 002/19 — document_01.pdf [2/4]"],
        ["warn", "page failed (document_01.pdf [2/4]): low confidence — retried"],
        ["ok", "page 002/19 — 588 tok (1.2s)"],
      ];
      setLogs(seed.map(([level, text], i) => ({ id: i + 1, time: stamp(), level, text })));
      setStage("processing");
    } else if (demo === "results") {
      setFiles(files);
      setResults(
        files.map((f, i) => {
          const tokens = 1200 + i * 340;
          return { file: f, tokens, seconds: 2.1 + i * 0.8, markdown: makePreview(f, tokens) };
        }),
      );
      setStage("results");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadedFiles = (entries: FileEntry[], label: string) => {
    setFiles(entries);
    setFolder(label);
    setStage("ready");
  };

  const pushLog = (level: LogLine["level"], text: string) =>
    setLogs((prev) => [...prev, { id: ++logSeq, time: stamp(), level, text }]);

  const start = () => {
    logSeq = 0;
    setLogs([]);
    setResults([]);
    setPaused(false);
    setProg({ done: 0, total: files.reduce((n, f) => n + f.pages, 0), eta: 0, rate: 0 });
    setStage("processing");

    const finish = () => {
      unlistenRef.current?.();
      unlistenRef.current = null;
    };

    startOcr(files, settings, {
      onLog: (l) => pushLog(l.level, l.text),
      onProgress: (done, total, eta, rate) => setProg({ done, total, eta, rate }),
      onFileDone: () => {},
      onDone: (rs) => {
        setResults(rs);
        setStage("results");
        finish();
      },
      onCancelled: () => {
        setPaused(false);
        setStage("ready");
        finish();
      },
      onError: (message) => {
        pushLog("err", message);
        setTimeout(() => {
          setStage("ready");
          finish();
        }, 1600);
      },
    })
      .then((unlisten) => {
        unlistenRef.current = unlisten;
      })
      .catch((e) => {
        pushLog("err", String(e));
        setStage("ready");
      });
  };

  const togglePause = () => {
    const next = !paused;
    setPaused(next);
    void (next ? ocrPause() : ocrResume()).catch(() => setPaused(!next));
  };

  const cancelRun = () => {
    void ocrCancel().catch(() => {});
  };

  const backHome = () => {
    setFiles([]);
    setResults([]);
    setLogs([]);
    setStage("home");
  };

  return (
    <MotionConfigShell staticMode={staticMode}>
      <AnimatePresence>
        <motion.div
          key={stage}
          className="absolute inset-0 flex flex-col"
          variants={stageVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          transition={stageTransition}
        >
          {stage === "home" && <HomeView onFiles={loadedFiles} />}
          {stage === "ready" && (
            <ReadyView
              folder={folder}
              files={files}
              settings={settings}
              onSettings={setSettings}
              onStart={start}
              onCancel={backHome}
            />
          )}
          {stage === "processing" && (
            <ProcessView
              logs={logs}
              done={prog.done}
              total={prog.total}
              etaSec={prog.eta}
              rate={prog.rate}
              paused={paused}
              settings={settings}
              onSettings={setSettings}
              onTogglePause={togglePause}
              onCancel={cancelRun}
            />
          )}
          {stage === "results" && (
            <ResultsView
              results={results}
              settings={settings}
              onSettings={setSettings}
              onNewBatch={backHome}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </MotionConfigShell>
  );
}

function MotionConfigShell({
  children,
  staticMode,
}: {
  children: React.ReactNode;
  staticMode: boolean;
}) {
  return (
    <MotionConfig reducedMotion={staticMode ? "always" : "user"}>
      <div
        className={`relative h-full w-full overflow-hidden bg-background${staticMode ? " static" : ""}`}
      >
        {children}
      </div>
    </MotionConfig>
  );
}
