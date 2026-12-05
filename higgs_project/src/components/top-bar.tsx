import { motion } from "motion/react";
import { SettingsButton, type OcrSettings } from "./settings";

export function TopBar({
  caption,
  settings,
  onSettings,
}: {
  caption: React.ReactNode;
  settings: OcrSettings;
  onSettings: (s: OcrSettings) => void;
}) {
  return (
    <motion.div
      variants={{
        initial: { opacity: 0, y: -10 },
        animate: {
          opacity: 1,
          y: 0,
          transition: { type: "spring", stiffness: 210, damping: 24 },
        },
        exit: { opacity: 0, y: -6, transition: { duration: 0.15, ease: "easeIn" } },
      }}
      className="flex items-center justify-between px-4 pt-3.5 pb-1"
    >
      <div className="truncate text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
        {caption}
      </div>
      <SettingsButton settings={settings} onChange={onSettings} />
    </motion.div>
  );
}
