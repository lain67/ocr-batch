use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, PhysicalSize, State, WindowEvent};

const MODEL_DIR: &str = "/mnt/grimlabs-xs1000/Higgs/model";

/// Model resolution order: HIGGS_MODEL_DIR → model/ next to the binary → the
/// mounted default. Keeps a portable dist working without env vars.
fn model_dir() -> String {
    if let Ok(v) = std::env::var("HIGGS_MODEL_DIR") {
        if PathBuf::from(&v).is_dir() {
            return v;
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            let m = d.join("model");
            if m.is_dir() {
                return m.to_string_lossy().into_owned();
            }
        }
    }
    MODEL_DIR.to_string()
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FileEntry {
    path: String,
    name: String,
    size_kb: u64,
    pages: u32,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ExportDoc {
    name: String,
    markdown: String,
    tokens: u64,
}

struct OcrJob {
    child: Child,
    stdin: Option<ChildStdin>,
}

#[derive(Default)]
struct JobState(Mutex<Option<OcrJob>>);

fn worker_script(app: &AppHandle) -> Result<PathBuf, String> {
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("python/ocr_worker.py");
    if dev.exists() {
        return Ok(dev);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            let p = d.join("python/ocr_worker.py");
            if p.exists() {
                return Ok(p);
            }
        }
    }
    if let Ok(res) = app.path().resource_dir() {
        let bundled = res.join("python/ocr_worker.py");
        if bundled.exists() {
            return Ok(bundled);
        }
    }
    Err("ocr_worker.py not found".into())
}

fn spawn_worker(
    app: &AppHandle,
    mode: &str,
    envs: &[(&str, String)],
    ram_cap_gb: Option<u32>,
) -> Result<(Child, ChildStdin), String> {
    let script = worker_script(app)?;

    let build = |wrapped: bool| {
        let mut cmd = if wrapped {
            let mut c = Command::new("systemd-run");
            c.args(["--user", "--scope", "-p", &format!("MemoryMax={}G", ram_cap_gb.unwrap()), "--"]);
            c
        } else {
            Command::new("python3")
        };
        cmd.arg(&script).arg(mode);
        for (k, v) in envs {
            cmd.env(k, v);
        }
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
    };

    let mut child = match build(ram_cap_gb.is_some()) {
        Ok(c) => c,
        Err(e) if ram_cap_gb.is_some() => {
            // systemd-run unavailable — run uncapped rather than fail
            let _ = app.emit(
                "ocr-event",
                serde_json::json!({ "type": "log", "level": "warn", "text": "systemd scope unavailable — RAM cap ignored" }),
            );
            match build(false) {
                Ok(c) => c,
                Err(e2) => return Err(format!("failed to spawn worker: {e2}")),
            }
        }
        Err(e) => return Err(format!("failed to spawn worker: {e}")),
    };
    // take stdin for config feeding; reader threads own stdout/stderr
    let stdin = child.stdin.take().expect("piped stdin");
    Ok((child, stdin))
}

/// Write a config line and take the worker's stdout/stderr for streaming.
fn feed_config(stdin: &mut ChildStdin, config: &serde_json::Value) -> Result<(), String> {
    stdin
        .write_all(serde_json::to_string(config).unwrap().as_bytes())
        .and_then(|_| stdin.write_all(b"\n"))
        .and_then(|_| stdin.flush())
        .map_err(|e| format!("worker stdin: {e}"))
}

#[tauri::command]
fn scan_paths(app: AppHandle, paths: Vec<String>) -> Result<Vec<FileEntry>, String> {
    let (mut child, mut stdin) = spawn_worker(&app, "scan", &[], None)?;
    feed_config(
        &mut stdin,
        &serde_json::json!({ "paths": paths }),
    )?;
    drop(stdin);

    let stdout = child.stdout.take().expect("piped stdout");
    let (tx, rx) = mpsc::channel::<Result<serde_json::Value, String>>();
    std::thread::spawn(move || {
        let mut text = String::new();
        for line in BufReader::new(stdout).lines().flatten() {
            text.push_str(&line);
            text.push('\n');
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) {
                if v.get("type").and_then(|t| t.as_str()) == Some("entries") {
                    let _ = tx.send(Ok(v));
                    return;
                }
                if v.get("type").and_then(|t| t.as_str()) == Some("error") {
                    let _ = tx.send(Err(v["message"].as_str().unwrap_or("scan error").into()));
                    return;
                }
            }
        }
        let _ = tx.send(Err("worker exited without entries".into()));
    });

    let msg = rx
        .recv_timeout(Duration::from_secs(60))
        .map_err(|_| "scan timed out".to_string())??;

    let entries: Vec<FileEntry> = serde_json::from_value(msg["entries"].clone())
        .map_err(|e| format!("bad scan payload: {e}"))?;
    let _ = child.wait();
    Ok(entries)
}

#[tauri::command]
fn start_ocr(
    app: AppHandle,
    state: State<JobState>,
    files: Vec<FileEntry>,
    settings: serde_json::Value,
) -> Result<(), String> {
    // stop any previous run
    if let Some(mut job) = state.0.lock().unwrap().take() {
        let _ = job.child.kill();
        let _ = job.child.wait();
    }

    // settings → worker environment: device / engine / RAM cap
    let device = settings
        .get("device")
        .and_then(|v| v.as_str())
        .unwrap_or("auto")
        .to_string();
    let engine = settings.get("engine").and_then(|v| v.as_bool()).unwrap_or(true);
    let ram = settings.get("maxRamGb").and_then(|v| v.as_f64()).unwrap_or(0.0);

    let mut envs: Vec<(&str, String)> = Vec::new();
    if device == "cpu" {
        envs.push(("HIGGS_FORCE_CPU", "1".into()));
    }
    if device == "cpu" || !engine {
        envs.push(("HIGGS_DISABLE_VLLM", "1".into()));
    }
    // --demo: real model load, simulated inference (~2 s/page, fake results)
    if std::env::args().any(|a| a == "--demo") {
        envs.push(("HIGGS_DEMO", "1".into()));
    }

    let ram_cap = if device == "cpu" && ram > 0.0 {
        Some(ram.round() as u32)
    } else {
        None
    };
    if let Some(gb) = ram_cap {
        let _ = app.emit(
            "ocr-event",
            serde_json::json!({ "type": "log", "level": "info", "text": format!("RAM capped at {gb} GB (systemd scope)") }),
        );
    }

    let (child, mut stdin) = spawn_worker(&app, "run", &envs, ram_cap)?;
    feed_config(
        &mut stdin,
        &serde_json::json!({ "model_dir": model_dir(), "files": files, "settings": settings }),
    )?;

    let mut job = OcrJob { child, stdin: Some(stdin) };
    let stdout = job.child.stdout.take().expect("piped stdout");
    let stderr = job.child.stderr.take().expect("piped stderr");
    let app_err = app.clone();
    let app_stream = app.clone();

    // stderr → warn logs (skip tqdm spam and kernel-fallback notices — those
    // are expected on CPU runs, where the worker deliberately stubs fla)
    std::thread::spawn(move || {
        for line in BufReader::new(stderr).lines().flatten() {
            if line.contains("it/s]")
                || line.contains("Loading weights")
                || line.contains("falling back to its reference PyTorch implementation")
                || line.len() > 2000
            {
                continue;
            }
            if line.trim().is_empty() {
                continue;
            }
            let text: String = line.chars().take(220).collect();
            let _ = app_err.emit("ocr-event", serde_json::json!({ "type": "log", "level": "warn", "text": format!("worker: {text}") }));
        }
    });

    std::thread::spawn(move || {
        let mut terminal = false;
        for line in BufReader::new(stdout).lines().flatten() {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else {
                continue;
            };
            match v.get("type").and_then(|t| t.as_str()) {
                Some("done") | Some("cancelled") | Some("error") => terminal = true,
                _ => {}
            }
            let _ = app_stream.emit("ocr-event", v);
        }
        // worker died without a terminal event (hard kill / crash)
        if !terminal {
            let _ = app_stream.emit(
                "ocr-event",
                serde_json::json!({ "type": "cancelled" }),
            );
        }
        if let Some(mut job) = app_stream.state::<JobState>().0.lock().unwrap().take() {
            job.stdin = None;
            let _ = job.child.wait();
        }
    });

    *state.0.lock().unwrap() = Some(job);
    Ok(())
}

#[tauri::command]
fn ocr_control(state: State<JobState>, cmd: String) -> Result<(), String> {
    let mut guard = state.0.lock().unwrap();
    match cmd.as_str() {
        "pause" | "resume" => {
            let job = guard.as_mut().ok_or("no active run")?;
            if let Some(stdin) = job.stdin.as_mut() {
                stdin
                    .write_all(cmd.as_bytes())
                    .and_then(|_| stdin.write_all(b"\n"))
                    .and_then(|_| stdin.flush())
                    .map_err(|e| e.to_string())?;
            }
            Ok(())
        }
        "cancel" => {
            let mut job = guard.take().ok_or("no active run")?;
            if let Some(stdin) = job.stdin.as_mut() {
                let _ = stdin.write_all(b"cancel\n");
                let _ = stdin.flush();
            }
            job.stdin = None;
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(2500));
                let _ = job.child.kill();
                let _ = job.child.wait();
            });
            Ok(())
        }
        _ => Err(format!("unknown control: {cmd}")),
    }
}

#[tauri::command]
fn export_zip(path: String, docs: Vec<ExportDoc>) -> Result<String, String> {
    let file = std::fs::File::create(&path).map_err(|e| format!("create: {e}"))?;
    let mut zip = zip::ZipWriter::new(file);
    let opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);

    let mut index = String::from("# higgs_project export\n\n| # | document | tokens |\n|---|----------|-------:|\n");
    let mut used = std::collections::HashMap::new();
    for (i, doc) in docs.iter().enumerate() {
        let stem = doc.name.rsplit_once('.').map(|x| x.0).unwrap_or(&doc.name);
        let safe: String = stem
            .chars()
            .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
            .collect();
        let counter = used.entry(safe.clone()).or_insert(0usize);
        *counter += 1;
        let entry = if *counter == 1 { safe.clone() } else { format!("{safe}_{}", *counter) };
        index.push_str(&format!("| {} | [{}](./{}.md) | {} |\n", i + 1, doc.name, entry, doc.tokens));
        zip.start_file(format!("{entry}.md"), opts.clone())
            .map_err(|e| e.to_string())?;
        zip.write_all(doc.markdown.as_bytes()).map_err(|e| e.to_string())?;
    }
    zip.start_file("index.md", opts).map_err(|e| e.to_string())?;
    zip.write_all(index.as_bytes()).map_err(|e| e.to_string())?;
    zip.finish().map_err(|e| e.to_string())?;
    Ok(path)
}

// keep the window square: snap the longer side back whenever the user drags
// an edge (small tolerance avoids a resize feedback loop)
fn enforce_square(win: &tauri::WebviewWindow) {
    let snap = win.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::Resized(size) = event {
            let (w, h) = (size.width, size.height);
            if w.abs_diff(h) > 4 {
                let side = w.min(h).max(200);
                let _ = snap.set_size(PhysicalSize::new(side, side));
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(JobState::default())
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                enforce_square(&win);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            scan_paths,
            start_ocr,
            ocr_control,
            export_zip
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(mut job) = app_handle
                    .state::<JobState>()
                    .0
                    .lock()
                    .unwrap()
                    .take()
                {
                    let _ = job.child.kill();
                    let _ = job.child.wait();
                }
            }
        });
}

// BufReader Read import used above for stderr drain helper potential
#[allow(dead_code)]
fn _assert_read<T: Read>(_t: T) {}
