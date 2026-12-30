//! Ephemeral loopback transport. Audio stays on this computer. The opt-in
//! text connector has its own bounded JSON routes and outbound policy.
use crate::{
    Result,
    audio::{Block, MAX_BYTES, Request as Window},
    engine::Engine,
};
use axum::{
    Json, Router,
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use std::{
    net::Ipv4Addr,
    path::PathBuf,
    process::Command,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::{net::TcpListener, sync::Semaphore};

struct App {
    host: String,
    origin: String,
    key: String,
    assets: PathBuf,
    engine: Mutex<Engine>,
    connectors: crate::connectors::Service,
    gate: Arc<Semaphore>,
    last: Mutex<Lease>,
}
struct Lease {
    views: usize,
    ping: Instant,
    ttl: Duration,
}
impl App {
    fn renew(&self, seconds: u64) {
        let mut lease = self.last.lock().unwrap();
        lease.ping = Instant::now();
        lease.ttl = Duration::from_secs(seconds);
    }
    fn authorized(&self, headers: &HeaderMap) -> bool {
        headers
            .get(header::ORIGIN)
            .is_some_and(|v| v.as_bytes() == self.origin.as_bytes())
            && headers
                .get("x-cueproof")
                .is_some_and(|v| v.as_bytes() == self.key.as_bytes())
    }
}
type Shared = Arc<App>;

// A real tab can disappear without firing pagehide, particularly in WebKit.
// Let the HTTP stream own a lease. Dropping the final response gives a page
// reload time to reconnect before reclaiming the models and shutting down.
struct View(Shared);
impl Drop for View {
    fn drop(&mut self) {
        let mut lease = self.0.last.lock().unwrap();
        lease.views -= 1;
        if lease.views == 0 {
            lease.ping = Instant::now();
            lease.ttl = Duration::from_secs(6);
        }
    }
}
// Report the actual executable, even when the browser runs under translation.
// The existing local lease provides this metadata without an extra request.
fn build_platform() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => "macos-arm64",
        ("windows", "x86_64") => "windows-x64",
        ("linux", "x86_64") => "linux-x64",
        ("linux", "aarch64") => "linux-arm64",
        _ => "unknown",
    }
}

async fn watch(State(app): State<Shared>) -> Response {
    app.last.lock().unwrap().views += 1;
    let beats = futures_util::stream::unfold((View(app), false), |(view, started)| async move {
        if started {
            tokio::time::sleep(Duration::from_secs(20)).await;
        }
        Some((
            Ok::<_, std::convert::Infallible>(Bytes::from_static(b"\n")),
            (view, true),
        ))
    });
    let mut response = Response::new(Body::from_stream(beats));
    response.headers_mut().insert(
        "x-cueproof-version",
        HeaderValue::from_static(env!("CARGO_PKG_VERSION")),
    );
    response.headers_mut().insert(
        "x-cueproof-platform",
        HeaderValue::from_static(build_platform()),
    );
    response
}

async fn guard(State(app): State<Shared>, req: Request, next: Next) -> Response {
    let h = req.headers();
    if !h
        .get(header::HOST)
        .is_some_and(|v| v.as_bytes() == app.host.as_bytes())
        || (req.method() == Method::POST && !app.authorized(h))
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut resp = next.run(req).await;
    let headers = resp.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(
        "cross-origin-resource-policy",
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(
        "cross-origin-opener-policy",
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(header::CONTENT_SECURITY_POLICY,HeaderValue::from_static(
        "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self' blob:; media-src blob:; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"));
    resp
}

async fn asset(State(app): State<Shared>, req: Request) -> Response {
    let (name, mime) = match req.uri().path() {
        "/" => ("index.html", "text/html; charset=utf-8"),
        "/decode.js" => ("decode.js", "text/javascript; charset=utf-8"),
        "/ac3.js" => ("ac3.js", "text/javascript; charset=utf-8"),
        "/dts.js" => ("dts.js", "text/javascript; charset=utf-8"),
        "/satellite-en.wav" => ("satellite-en.wav", "audio/wav"),
        "/satellite-ru.wav" => ("satellite-ru.wav", "audio/wav"),
        "/review.js" => ("review.js", "text/javascript; charset=utf-8"),
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    match std::fs::read(app.assets.join(name)) {
        Ok(b) => ([(header::CONTENT_TYPE, mime)], b).into_response(),
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "Extract the entire Cueproof archive before opening it.",
        )
            .into_response(),
    }
}

async fn listen(
    State(app): State<Shared>,
    req: Request,
) -> std::result::Result<Json<Block>, StatusCode> {
    let cfg: Window = req
        .headers()
        .get("x-window")
        .and_then(|h| serde_json::from_slice(h.as_bytes()).ok())
        .ok_or(StatusCode::BAD_REQUEST)?;
    let size = req
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.parse::<usize>().ok())
        .filter(|&n| n % 4 == 0 && n <= MAX_BYTES && cfg.valid(n / 4))
        .ok_or(StatusCode::BAD_REQUEST)?;
    // Acquire before reading the body. The permit lives until the CPU work ends,
    // even if a client closes the page while inference is running.
    let permit = tokio::time::timeout(Duration::from_secs(30), app.gate.clone().acquire_owned())
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let body: Bytes = tokio::time::timeout(
        Duration::from_secs(30),
        axum::body::to_bytes(req.into_body(), size),
    )
    .await
    .map_err(|_| StatusCode::REQUEST_TIMEOUT)?
    .map_err(|_| StatusCode::BAD_REQUEST)?;
    if body.len() != size {
        return Err(StatusCode::BAD_REQUEST);
    }
    app.renew(1800);
    let result = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let pcm = body
            .as_chunks::<4>()
            .0
            .iter()
            .map(|s| f32::from_le_bytes(*s))
            .collect::<Vec<_>>();
        drop(body);
        let mut engine = app
            .engine
            .lock()
            .map_err(|_| "engine unavailable".to_owned())?;
        cfg.run(&mut engine, &pcm).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    match result {
        Ok(block) => Ok(Json(block)),
        Err(err) => {
            eprintln!("Local recognition failed: {err}");
            Err(StatusCode::UNPROCESSABLE_ENTITY)
        }
    }
}

async fn connector(
    State(app): State<Shared>,
    axum::extract::Path(action): axum::extract::Path<String>,
    body: Bytes,
) -> Response {
    app.connectors
        .call(&action, &body, &app.host, &app.origin)
        .await
        .into_response()
}

async fn callback(State(app): State<Shared>, req: Request) -> Response {
    if req.method() != Method::GET {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    app.connectors
        .callback(req.uri().query().unwrap_or(""))
        .await
}

pub(crate) fn open(url: &str) -> Result<()> {
    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("/usr/bin/open");
    #[cfg(target_os = "linux")]
    let mut cmd = Command::new("xdg-open");
    #[cfg(windows)]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new("rundll32.exe");
        cmd.creation_flags(0x08000000)
            .arg("url.dll,FileProtocolHandler");
        cmd
    };
    // The random URL is generated by Cueproof and never interpreted by a shell.
    let mut child = cmd.arg(url).spawn()?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

async fn run(assets: PathBuf, launch: bool) -> Result<()> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let host = listener.local_addr()?.to_string();
    let mut random = [0; 32];
    getrandom::fill(&mut random).map_err(|_| "could not generate a session key")?;
    let key = random
        .iter()
        .map(|x| format!("{x:02x}"))
        .collect::<String>();
    let origin = format!("http://{host}");
    let url = format!("{origin}/#{key}");
    let state = Arc::new(App {
        host,
        origin,
        key,
        engine: Mutex::new(Engine::new(assets.clone())),
        connectors: crate::connectors::Service::new(),
        assets,
        gate: Arc::new(Semaphore::new(1)),
        last: Mutex::new(Lease {
            views: 0,
            ping: Instant::now(),
            ttl: Duration::from_secs(120),
        }),
    });
    let router = Router::new()
        // asset() owns the complete static allowlist, including optional codecs.
        .fallback(get(asset))
        .route("/listen", post(listen))
        .route("/watch", post(watch))
        .route("/auth/callback", get(callback))
        .route(
            "/connectors/{action}",
            post(connector).layer(DefaultBodyLimit::max(crate::connectors::BODY_LIMIT)),
        )
        .route(
            "/close",
            post(|State(app): State<Shared>| async move {
                app.renew(6);
                StatusCode::NO_CONTENT
            }),
        )
        .layer(DefaultBodyLimit::max(MAX_BYTES))
        .layer(middleware::from_fn_with_state(state.clone(), guard))
        .with_state(state.clone());
    if launch {
        open(&url)?
    } else {
        println!("{url}")
    }
    let stop = async move {
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            let lease = state.last.lock().unwrap();
            if lease.views == 0 && lease.ping.elapsed() > lease.ttl {
                break;
            }
        }
    };
    axum::serve(listener, router)
        .with_graceful_shutdown(stop)
        .await?;
    Ok(())
}

pub fn start(assets: PathBuf, launch: bool) -> Result<()> {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()?
        .block_on(run(assets, launch))
}
