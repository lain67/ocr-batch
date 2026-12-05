import { isSupported, type FileEntry } from "./types";

/** Deterministic mock page count per file — pdfs get several pages, images one. */
const pagesFor = (name: string, sizeKb: number): number => {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return 2 + ((sizeKb + name.length) % 11); // 2–12
  return 1;
};

const toEntry = (file: File, path: string): FileEntry => ({
  name: file.name,
  path,
  sizeKb: Math.max(1, Math.round(file.size / 1024)),
  pages: pagesFor(file.name, file.size),
});

/** From a `webkitdirectory` input selection. */
export const filesFromInput = (list: FileList): FileEntry[] => {
  return Array.from(list)
    .filter((f) => isSupported(f.webkitRelativePath || f.name))
    .map((f) => toEntry(f, f.webkitRelativePath || f.name));
};

const readFileEntry = (entry: FileSystemFileEntry, prefix: string): Promise<FileEntry> =>
  new Promise((resolve, reject) =>
    entry.file((f) => resolve(toEntry(f, prefix + f.name)), reject),
  );

const readDirEntry = async (
  entry: FileSystemDirectoryEntry,
  prefix: string,
  budget: { left: number },
): Promise<FileEntry[]> => {
  const reader = entry.createReader();
  const out: FileEntry[] = [];
  // readEntries only returns a page at a time — drain until empty
  const readBatch = (): Promise<FileSystemEntry[]> =>
    new Promise((resolve, reject) => reader.readEntries(resolve, reject));
  let batch = await readBatch();
  while (batch.length > 0 && budget.left > 0) {
    for (const e of batch) {
      if (budget.left <= 0) break;
      if (e.isFile) {
        out.push(await readFileEntry(e as FileSystemFileEntry, prefix));
        budget.left -= 1;
      } else if (e.isDirectory) {
        out.push(
          ...(await readDirEntry(e as FileSystemDirectoryEntry, `${prefix}${e.name}/`, budget)),
        );
      }
    }
    batch = await readBatch();
  }
  return out;
};

/** From a drag & drop gesture, walking dropped folders recursively (capped at 999 files). */
export const filesFromDrop = async (dt: DataTransfer): Promise<FileEntry[]> => {
  const entries: FileSystemEntry[] = [];
  for (const item of Array.from(dt.items)) {
    const e = typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null;
    if (e) entries.push(e);
  }

  if (entries.length === 0) {
    // fallback: plain file list
    return Array.from(dt.files)
      .filter((f) => isSupported(f.name))
      .map((f) => toEntry(f, f.name));
  }

  const budget = { left: 999 };
  const out: FileEntry[] = [];
  for (const e of entries) {
    if (budget.left <= 0) break;
    if (e.isFile) {
      out.push(await readFileEntry(e as FileSystemFileEntry, ""));
      budget.left -= 1;
    } else if (e.isDirectory) {
      out.push(
        ...(await readDirEntry(e as FileSystemDirectoryEntry, `${e.name}/`, budget)),
      );
    }
  }
  return out.filter((f) => isSupported(f.name));
};

/** Best-effort display name for a selection: the dropped/picked folder, or "selection". */
export const folderLabelFor = (files: FileEntry[], fallbackName?: string): string => {
  if (fallbackName) return fallbackName;
  const first = files[0]?.path ?? "";
  const top = first.split("/")[0];
  return first.includes("/") ? top : "selection";
};
