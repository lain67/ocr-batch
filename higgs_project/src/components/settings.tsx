import { motion } from "motion/react";
import { Settings } from "lucide-react";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type Device = "auto" | "gpu" | "cpu";
export type Resolution = "light" | "standard" | "high";

export type OcrSettings = {
  lang: "en" | "zh" | "ka";
  bboxes: boolean;
  res: Resolution;
  device: Device;
  concurrency: number;
  maxRamGb: number;
  engine: boolean;
};

export const DEFAULT_SETTINGS: OcrSettings = {
  lang: "en",
  bboxes: false,
  res: "standard",
  device: "auto",
  concurrency: 4,
  maxRamGb: 8,
  engine: true,
};

const LANGS: { id: OcrSettings["lang"]; label: string }[] = [
  { id: "en", label: "EN" },
  { id: "zh", label: "ZH" },
  { id: "ka", label: "KA" },
];

const DEVICES: { id: Device; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "gpu", label: "GPU" },
  { id: "cpu", label: "CPU" },
];

const RESOLUTIONS: { id: Resolution; label: string }[] = [
  { id: "light", label: "Light · 1024" },
  { id: "standard", label: "Standard · 1536" },
  { id: "high", label: "High · 2048" },
];

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "rounded-md px-2 py-1 text-[10px] font-medium transition-colors",
        active
          ? "bg-primary text-primary-foreground"
          : "text-muted-foreground hover:bg-white/[0.06] hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="py-2.5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
          {label}
        </span>
        {children}
      </div>
      {hint && (
        <p className="mt-1 text-[9px] leading-snug text-muted-foreground/50">{hint}</p>
      )}
    </div>
  );
}

export function SettingsButton({
  settings,
  onChange,
}: {
  settings: OcrSettings;
  onChange: (s: OcrSettings) => void;
}) {
  const set = (patch: Partial<OcrSettings>) => onChange({ ...settings, ...patch });

  return (
    <Dialog>
      <DialogTrigger asChild>
        <motion.button
          aria-label="Settings"
          className="grid size-7 place-items-center rounded-lg text-muted-foreground outline-none hover:bg-white/[0.06] hover:text-foreground transition-colors"
          whileHover={{ rotate: 90 }}
          whileTap={{ scale: 0.9 }}
          transition={{ type: "spring", stiffness: 260, damping: 18 }}
        >
          <Settings className="size-3.5" strokeWidth={1.5} />
        </motion.button>
      </DialogTrigger>
      <DialogContent className="max-w-[330px] gap-0 rounded-xl border-white/[0.08] bg-card/95 p-4 backdrop-blur-md">
        <div className="max-h-[520px] overflow-y-auto pr-1">
          <DialogTitle className="text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground">
            Pipeline settings
          </DialogTitle>

          <Row label="Device">
            <div className="flex gap-1">
              {DEVICES.map((d) => (
                <Chip
                  key={d.id}
                  active={settings.device === d.id}
                  onClick={() => set({ device: d.id })}
                >
                  {d.label}
                </Chip>
              ))}
            </div>
          </Row>
          <p className="-mt-1 text-[9px] leading-snug text-muted-foreground/50">
            {settings.device === "cpu"
              ? "Offloads every page to CPU — no VRAM needed, ~45× slower."
              : settings.device === "gpu"
                ? "Always uses the GPU; skips the vLLM engine when VRAM is tight."
                : "GPU when there is headroom, CPU offload otherwise."}
          </p>

          <Separator className="my-1 bg-white/[0.06]" />

          <Row label="Pages in flight">
            <div className="flex items-center gap-2">
              <Slider
                value={[settings.concurrency]}
                min={1}
                max={16}
                step={1}
                onValueChange={([v]) => set({ concurrency: v })}
                className="w-28"
              />
              <Badge variant="outline" className="rounded-md border-white/10 font-mono text-[9px]">
                {settings.concurrency}
              </Badge>
            </div>
          </Row>

          <Row label="Max RAM" hint="Applies when offloading to CPU.">
            <div className="flex items-center gap-2">
              <Slider
                value={[settings.maxRamGb]}
                min={2}
                max={16}
                step={1}
                onValueChange={([v]) => set({ maxRamGb: v })}
                className="w-28"
              />
              <Badge variant="outline" className="rounded-md border-white/10 font-mono text-[9px]">
                {settings.maxRamGb} GB
              </Badge>
            </div>
          </Row>

          <Row label="vLLM engine" hint="CUDA-graphs runtime — ~4× decode speed. Falls back automatically when VRAM is tight.">
            <Switch checked={settings.engine} onCheckedChange={(v) => set({ engine: v })} />
          </Row>

          <Separator className="my-1 bg-white/[0.06]" />

          <Row label="Resolution">
            <div className="flex gap-1">
              {RESOLUTIONS.map((r) => (
                <Chip
                  key={r.id}
                  active={settings.res === r.id}
                  onClick={() => set({ res: r.id })}
                >
                  {r.label.split(" · ")[0]}
                </Chip>
              ))}
            </div>
          </Row>
          <p className="-mt-1 text-[9px] leading-snug text-muted-foreground/50">
            {RESOLUTIONS.find((r) => r.id === settings.res)?.label} · pixel budget per page
          </p>

          <Row label="Language">
            <div className="flex gap-1">
              {LANGS.map((l) => (
                <Chip
                  key={l.id}
                  active={settings.lang === l.id}
                  onClick={() => set({ lang: l.id })}
                >
                  {l.label}
                </Chip>
              ))}
            </div>
          </Row>

          <Row label="Bounding boxes">
            <Switch checked={settings.bboxes} onCheckedChange={(v) => set({ bboxes: v })} />
          </Row>
        </div>

        <DialogClose asChild>
          <Button className="mt-3 h-7 w-full rounded-lg text-[11px] transition-transform active:scale-[0.98]">
            Done
          </Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
