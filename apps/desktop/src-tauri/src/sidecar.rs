// The vyred sidecar: the device-role daemon that runs beside the window (ARCH 5.10, 7.13).
// The shell starts it on a free loopback port, reads its "listening on <url>" line, waits for /healthz,
// restarts it if it dies (a few times a minute at most) and stops it when the app exits.
// The page never fetches the daemon from the webview origin; it asks the shell (commands.rs), so no CORS
// opening is needed on the daemon.

use serde::Serialize;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

pub const EVENT: &str = "vyre://sidecar";
const SERVER_EVENT: &str = "vyre://server-sidecar";
/// The Team Space the app hosts when a Mac is run as the Space server (macserver.rs): a fixed loopback port so the address the person signs in to survives a restart.
pub const MAC_SERVER_PORT: u16 = 8425;
/// People reach that Space through Vyre's relay, as with `install.sh --relay`; no port on the Mac is opened to the internet.
pub const MAC_SERVER_RELAY: &str = "https://relay.vyre.run";
const MAX_RESTARTS_PER_MINUTE: usize = 5;
const HEALTH_WAIT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Starting,
    Ready,
    Restarting,
    Failed,
    Stopped,
}

#[derive(Debug, Clone, Serialize)]
pub struct Status {
    pub phase: Phase,
    pub url: Option<String>,
    pub version: Option<String>,
    pub restarts: usize,
    pub error: Option<String>,
}

impl Status {
    fn new(phase: Phase) -> Self {
        Status { phase, url: None, version: None, restarts: 0, error: None }
    }
}

#[derive(Default)]
pub struct Sidecar {
    pub status: Mutex<Option<Status>>,
    pub personal: bool,
    pub server: bool,
    pub ensure: Mutex<()>,
    generation: AtomicU64,
    child: Mutex<Option<CommandChild>>,
    admin_token: Mutex<Option<String>>,
    stopping: Mutex<bool>,
    starts: Mutex<Vec<Instant>>,
}

impl Sidecar {
    pub fn personal() -> Self { Self { personal: true, ..Default::default() } }
    /// The Mac Space server: a team Space with a relay, not the device daemon and not the Personal Space.
    pub fn server() -> Self { Self { server: true, ..Default::default() } }
}

pub type Shared = Arc<Sidecar>;

/// `vyred 0.0.0 device - listening on http://127.0.0.1:41233` gives the URL.
pub fn parse_listening(line: &str) -> Option<String> {
    let at = line.find("listening on ")?;
    let url = line[at + "listening on ".len()..].trim();
    if url.starts_with("http://127.0.0.1:") || url.starts_with("http://localhost:") || url.starts_with("http://[::1]:") {
        Some(url.to_string())
    } else {
        None
    }
}

/// The version word out of the same line, `vyred <version> <roles> ...`.
pub fn parse_version(line: &str) -> Option<String> {
    let mut words = line.split_whitespace();
    if words.next()? != "vyred" {
        return None;
    }
    words.next().map(|s| s.to_string())
}

fn host_port(url: &str) -> Option<SocketAddr> {
    let rest = url.strip_prefix("http://")?;
    let hp = rest.split('/').next()?;
    let hp = hp.replace("localhost", "127.0.0.1");
    hp.parse().ok()
}

/// GET /healthz over a plain socket, no HTTP crate. True on any 200: the daemon answering is what the shell needs;
/// its own `ok` flag also reflects machine probes (disk encryption, clock) that the page shows, not a reason to restart it.
pub fn healthy(url: &str) -> bool {
    let addr = match host_port(url) {
        Some(a) => a,
        None => return false,
    };
    let mut s = match TcpStream::connect_timeout(&addr, Duration::from_millis(800)) {
        Ok(s) => s,
        Err(_) => return false,
    };
    let _ = s.set_read_timeout(Some(Duration::from_millis(1500)));
    let _ = s.set_write_timeout(Some(Duration::from_millis(1500)));
    if s.write_all(format!("GET /healthz HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n").as_bytes()).is_err() {
        return false;
    }
    let mut text = String::new();
    let _ = s.read_to_string(&mut text);
    text.starts_with("HTTP/1.1 200")
}

/// Ask the daemon itself to close its stores and remove its coordination file.
/// This is deliberately a loopback-only, token-authenticated control call; on
/// Windows a process kill cannot deliver Node's graceful signal handler.
pub(crate) fn graceful_stop(url: &str, token: &str) -> bool {
    let addr = match host_port(url) {
        Some(a) => a,
        None => return false,
    };
    let mut s = match TcpStream::connect_timeout(&addr, Duration::from_millis(800)) {
        Ok(s) => s,
        Err(_) => return false,
    };
    let _ = s.set_read_timeout(Some(Duration::from_millis(1500)));
    let _ = s.set_write_timeout(Some(Duration::from_millis(1500)));
    let request = format!("POST /local/daemon/stop HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {token}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    if s.write_all(request.as_bytes()).is_err() { return false; }
    let mut text = String::new();
    let _ = s.read_to_string(&mut text);
    text.starts_with("HTTP/1.1 202")
}

/// Where the daemon's program lives: VYRE_RUNTIME_DIR (dev), else the bundled `runtime` resource.
pub(crate) fn runtime_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(dir) = std::env::var("VYRE_RUNTIME_DIR") {
        return Ok(PathBuf::from(dir));
    }
    app.path().resource_dir().map(|d| d.join("runtime")).map_err(|e| e.to_string())
}

/// Fixed native process specification, also exercised by the real-daemon integration test.
pub(crate) fn launch_args(entry: PathBuf, data: &std::path::Path, personal: bool) -> Result<Vec<String>,String> {
 let mut args=vec![entry.to_string_lossy().to_string(),"--role".into(),if personal {"space,device"}else{"device"}.into(),"--data-dir".into(),data.to_string_lossy().to_string(),"--host".into(),"127.0.0.1".into(),"--port".into(),"0".into()];
 if personal {args.extend(["--space-kind".into(),"personal".into(),"--space-name".into(),"Personal".into(),"--space".into(),crate::personal::profile_space_id(data)?,"--peers".into()]);}Ok(args)
}

/// `vyred` arguments for the Mac Space server: a team Space (role space and device) on a fixed loopback port, linked outward to the relay. The page chooses none of it.
pub(crate) fn server_launch_args(entry: PathBuf, data: &std::path::Path) -> Result<Vec<String>, String> {
    let space = crate::personal::profile_space_id_in(data, "server-profile.json")?;
    Ok(vec![
        entry.to_string_lossy().to_string(),
        "--role".into(), "space,device".into(),
        "--data-dir".into(), data.to_string_lossy().to_string(),
        "--host".into(), "127.0.0.1".into(),
        "--port".into(), MAC_SERVER_PORT.to_string(),
        "--space-kind".into(), "team".into(),
        "--space-name".into(), "Team Space".into(),
        "--space".into(), space,
        "--relay".into(), MAC_SERVER_RELAY.into(),
    ])
}

fn set(app: &AppHandle, shared: &Shared, status: Status) {
    if let Ok(mut s) = shared.status.lock() {
        *s = Some(status.clone());
    }
    let ready = status.phase == Phase::Ready;
    let event = if shared.server { SERVER_EVENT } else if shared.personal { "vyre://personal-sidecar" } else { EVENT };
    let _ = app.emit(event, status);
    // a daemon that has just started holds none of the Team Space sessions the app handed over; give them again
    if ready {
        crate::chrome::relink(shared);
    }
}

fn may_start(shared: &Shared) -> bool {
    let mut starts = match shared.starts.lock() {
        Ok(s) => s,
        Err(_) => return false,
    };
    let now = Instant::now();
    starts.retain(|t| now.duration_since(*t) < Duration::from_secs(60));
    if starts.len() >= MAX_RESTARTS_PER_MINUTE {
        return false;
    }
    starts.push(now);
    true
}

/// Start (or restart) the daemon. Returns at once; progress arrives as EVENT and through `current`.
pub fn start(app: &AppHandle, shared: &Shared, restarts: usize) {
    if !may_start(shared) {
        let mut st = Status::new(Phase::Failed);
        st.restarts = restarts;
        st.error = Some("the background service stopped five times in a minute".to_string());
        set(app, shared, st);
        return;
    }
    let generation = shared.generation.fetch_add(1, Ordering::SeqCst) + 1;
    if let Ok(mut child) = shared.child.lock() { if let Some(old) = child.take() { let _ = old.kill(); } }
    let mut st = Status::new(if restarts == 0 { Phase::Starting } else { Phase::Restarting });
    st.restarts = restarts;
    set(app, shared, st);

    let data = match app.path().app_data_dir() {
        Ok(dir) => dir.join(if shared.server { "server" } else if shared.personal { "personal" } else { "vyred" }),
        Err(e) => {
            let mut st = Status::new(Phase::Failed);
            st.restarts = restarts;
            st.error = Some(e.to_string());
            set(app, shared, st);
            return;
        }
    };
    let launched = (|| -> Result<_, String> {
        let runtime = runtime_dir(app)?;
        let entry = runtime.join("host").join("src").join("daemon").join("main.ts");
        std::fs::create_dir_all(&data).map_err(|e| e.to_string())?;
        let args = if shared.server { server_launch_args(entry, &data)? } else { launch_args(entry, &data, shared.personal)? };
        // the compile cache folder is named by the app's own version, so an update leaves each version its own and removes the old (host/src/daemon/compile-cache.ts); VYRE_VERSION is not set here, it also picks the server's images
        let cmd = app.shell().sidecar("vyred").map_err(|e| e.to_string())?.args(args).env("VYRE_CACHE_VERSION", app.package_info().version.to_string())
            // the server ends with this app, and first ends what an earlier app left on its data folder (host/src/daemon/app-server.ts)
            .env("VYRE_APP_PID", std::process::id().to_string()).current_dir(runtime);
        cmd.spawn().map_err(|e| e.to_string())
    })();

    let (mut rx, child) = match launched {
        Ok(pair) => pair,
        Err(e) => {
            let mut st = Status::new(Phase::Failed);
            st.restarts = restarts;
            st.error = Some(e);
            set(app, shared, st);
            return;
        }
    };
    if let Ok(mut c) = shared.child.lock() {
        *c = Some(child);
    }

    let app2 = app.clone();
    let shared2 = shared.clone();
    tauri::async_runtime::spawn(async move {
        let mut url: Option<String> = None;
        let mut version: Option<String> = None;
        while let Some(event) = rx.recv().await {
            if shared2.generation.load(Ordering::SeqCst) != generation { break; }
            match event {
                CommandEvent::Stdout(bytes) => {
                    let text = String::from_utf8_lossy(&bytes).to_string();
                    for line in text.lines() {
                        if let Some(u) = parse_listening(line) {
                            version = parse_version(line);
                            url = Some(u.clone());
                            let (a, s, v) = (app2.clone(), shared2.clone(), version.clone());
                            let data = data.clone();
                            std::thread::spawn(move || wait_ready(&a, &s, u, v, restarts, data, generation));
                        }
                    }
                }
                CommandEvent::Stderr(bytes) => {
                    eprintln!("vyred: {}", String::from_utf8_lossy(&bytes).trim_end());
                }
                CommandEvent::Error(e) => eprintln!("vyred error: {e}"),
                CommandEvent::Terminated(payload) => {
                    if let Ok(mut c) = shared2.child.lock() {
                        *c = None;
                    }
                    let stopping = shared2.stopping.lock().map(|s| *s).unwrap_or(true);
                    if stopping {
                        set(&app2, &shared2, Status::new(Phase::Stopped));
                    } else {
                        eprintln!("vyred ended with {:?} (url {:?}, version {:?}), restarting", payload.code, url, version);
                        std::thread::sleep(Duration::from_millis(800));
                        if shared2.generation.load(Ordering::SeqCst) == generation { start(&app2, &shared2, restarts + 1); }
                    }
                    break;
                }
                _ => {}
            }
        }
    });
}

fn wait_ready(app: &AppHandle, shared: &Shared, url: String, version: Option<String>, restarts: usize, data: PathBuf, generation: u64) {
    let begun = Instant::now();
    while begun.elapsed() < HEALTH_WAIT {
        if shared.generation.load(Ordering::SeqCst) != generation { return; }
        if healthy(&url) {
            if shared.generation.load(Ordering::SeqCst) != generation { return; }
            if let Ok(token) = std::fs::read_to_string(data.join("admin.token")) {
                if let Ok(mut saved) = shared.admin_token.lock() { *saved = Some(token.trim().to_string()); }
            }
            let mut st = Status::new(Phase::Ready);
            st.url = Some(url);
            st.version = version;
            st.restarts = restarts;
            println!("vyre-desktop: sidecar ready at {}", st.url.as_deref().unwrap_or("-"));
            set(app, shared, st);
            return;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    let mut st = Status::new(Phase::Failed);
    st.url = Some(url);
    st.restarts = restarts;
    st.error = Some("the background service did not answer in time".to_string());
    set(app, shared, st);
}

/// One loopback request to a running daemon with its admin token. True when it answers 2xx. Used to hand the daemon things only the shell may (chrome.rs).
pub(crate) fn local_request(shared: &Shared, method: &str, path: &str, body: &str) -> bool {
    let url = match current(shared).url {
        Some(u) => u,
        None => return false,
    };
    let token = match shared.admin_token.lock().ok().and_then(|t| t.clone()) {
        Some(t) => t,
        None => return false,
    };
    let addr = match host_port(&url) {
        Some(a) => a,
        None => return false,
    };
    let mut s = match TcpStream::connect_timeout(&addr, Duration::from_millis(800)) {
        Ok(s) => s,
        Err(_) => return false,
    };
    let _ = s.set_read_timeout(Some(Duration::from_millis(1500)));
    let _ = s.set_write_timeout(Some(Duration::from_millis(1500)));
    let request = format!("{method} {path} HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    if s.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut text = String::new();
    let _ = s.read_to_string(&mut text);
    text.starts_with("HTTP/1.1 2")
}

/// One loopback request with the admin token that returns the answer's body on a 2xx (the app's update asks what is running before it stops a daemon, updater.rs). None when the daemon is not
/// ready, does not answer or refuses.
pub(crate) fn local_json(shared: &Shared, method: &str, path: &str) -> Option<String> {
    let url = current(shared).url?;
    let token = shared.admin_token.lock().ok().and_then(|t| t.clone())?;
    let addr = host_port(&url)?;
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_millis(800)).ok()?;
    let _ = s.set_read_timeout(Some(Duration::from_millis(5000)));
    let _ = s.set_write_timeout(Some(Duration::from_millis(1500)));
    let request = format!("{method} {path} HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {token}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    s.write_all(request.as_bytes()).ok()?;
    let mut text = String::new();
    let _ = s.read_to_string(&mut text);
    if !text.starts_with("HTTP/1.1 2") { return None; }
    text.split_once("\r\n\r\n").map(|(_, body)| body.to_string())
}

/// The daemon's process is up (started and not yet ended).
pub fn is_running(shared: &Shared) -> bool {
    shared.child.lock().map(|c| c.is_some()).unwrap_or(false)
}

/// Stop the daemon and wait until its process has really ended, so its program and files can be replaced (on Windows a running program cannot be). A daemon that has not ended by `timeout`
/// is killed. True when it ended on its own.
pub fn stop_and_wait(shared: &Shared, timeout: Duration) -> bool {
    stop(shared);
    let begun = Instant::now();
    while begun.elapsed() < timeout {
        if !is_running(shared) { return true; }
        std::thread::sleep(Duration::from_millis(100));
    }
    if let Ok(mut c) = shared.child.lock() {
        if let Some(child) = c.take() { let _ = child.kill(); }
    }
    std::thread::sleep(Duration::from_millis(300));
    false
}

/// Start a daemon again after `stop_and_wait`, when the update did not install: the restart loop takes it back.
pub fn resume(app: &AppHandle, shared: &Shared) {
    if let Ok(mut s) = shared.stopping.lock() { *s = false; }
    start(app, shared, 0);
}

pub fn current(shared: &Shared) -> Status {
    shared.status.lock().ok().and_then(|s| s.clone()).unwrap_or_else(|| Status::new(Phase::Starting))
}

/// Stop the daemon for good (app exit). The restart loop sees `stopping` and lets it go.
pub fn stop(shared: &Shared) {
    if let Ok(mut s) = shared.stopping.lock() {
        *s = true;
    }
    let status = current(shared);
    let token = shared.admin_token.lock().ok().and_then(|t| t.clone());
    if status.url.as_deref().zip(token.as_deref()).map(|(url, token)| graceful_stop(url, token)).unwrap_or(false) {
        return;
    }
    if let Ok(mut c) = shared.child.lock() {
        if let Some(child) = c.take() {
            let _ = child.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn listening_line_gives_the_loopback_url_and_version() {
        let line = "vyred 0.6.9 device - listening on http://127.0.0.1:41233";
        assert_eq!(parse_listening(line).as_deref(), Some("http://127.0.0.1:41233"));
        assert_eq!(parse_version(line).as_deref(), Some("0.6.9"));
    }

    #[test]
    fn a_non_loopback_address_is_not_trusted() {
        assert!(parse_listening("vyred 1 device - listening on http://10.0.0.5:8420").is_none());
        assert!(parse_listening("starting up").is_none());
        assert!(parse_version("noise 1 2").is_none());
    }

    #[test]
    fn host_port_reads_loopback_urls() {
        assert_eq!(host_port("http://127.0.0.1:8420").map(|a| a.port()), Some(8420));
        assert_eq!(host_port("http://localhost:9").map(|a| a.port()), Some(9));
        assert!(host_port("https://x").is_none());
    }

    #[test]
    fn nothing_listening_is_not_healthy() {
        assert!(!healthy("http://127.0.0.1:1"));
    }

    #[test]
    fn the_mac_server_is_a_team_space_on_a_fixed_loopback_port_linked_to_the_relay() {
        let dir = std::env::temp_dir().join(format!("vyre-server-args-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir_all(&dir).unwrap();
        let args = server_launch_args(PathBuf::from("main.ts"), &dir).unwrap();
        let after = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).cloned();
        assert_eq!(after("--role").as_deref(), Some("space,device"));
        assert_eq!(after("--space-kind").as_deref(), Some("team"));
        assert_eq!(after("--host").as_deref(), Some("127.0.0.1"));
        assert_eq!(after("--port"), Some(MAC_SERVER_PORT.to_string()));
        assert_eq!(after("--relay").as_deref(), Some(MAC_SERVER_RELAY));
        assert!(after("--space").unwrap().starts_with("spc_"));
        // the Space keeps its id across restarts, and the data folder is the one given
        assert_eq!(server_launch_args(PathBuf::from("main.ts"), &dir).unwrap(), args);
        assert_eq!(after("--data-dir").as_deref(), Some(dir.to_str().unwrap()));
        assert!(dir.join("server-profile.json").is_file());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn restarts_are_capped_per_minute() {
        let shared: Shared = Arc::new(Sidecar::default());
        for _ in 0..MAX_RESTARTS_PER_MINUTE {
            assert!(may_start(&shared));
        }
        assert!(!may_start(&shared));
    }
}
