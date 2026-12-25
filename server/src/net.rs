use crate::{game::*, protocol::*, sight::Notice, world::MAPS};
use axum::{
    Router,
    extract::{
        State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    http::{HeaderMap, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::get,
    serve::ListenerExt,
};
use std::{
    hash::{BuildHasher, RandomState},
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::{
    net::TcpListener,
    sync::{Semaphore, broadcast, watch},
    time::{interval, timeout},
};
use tracing::info;
include!(concat!(env!("OUT_DIR"), "/assets.rs"));

#[derive(Clone)]
struct Room {
    game: Arc<Mutex<Game>>,
    frames: watch::Sender<Arc<Frame>>,
    effects: broadcast::Sender<Notice>,
    stop: watch::Sender<bool>,
    limit: Arc<Semaphore>,
    fps: u32,
    mode: &'static str,
}
/// The free-for-all room, then the team room. Each has its own match and simulation thread.
type Host = [Room; 2];
struct Seat(Room, usize);
impl Drop for Seat {
    fn drop(&mut self) {
        self.0.game.lock().unwrap().leave(self.1);
        info!(room = self.0.mode, id = self.1, "left");
    }
}
fn simulate(room: Room) {
    let dt = Duration::from_nanos(1_000_000_000 / 64);
    let mut next = Instant::now();
    let mut start = next;
    let (mut cost, mut peak, mut ticks, mut rate, mut acc) = (0u128, 0u128, 0u32, 6400u16, 0u32);
    while !*room.stop.borrow() {
        next += dt;
        let t = Instant::now();
        ticks += 1;
        acc += room.fps;
        let publish = acc >= 64;
        if publish {
            acc -= 64;
        }
        let (effects, frame) = {
            let mut g = room.game.lock().unwrap();
            g.step();
            // Copy the batch out of the lock before waking any network tasks.
            let batch = g.notices();
            let frame = (publish && g.count() > 0).then(|| Arc::new(Frame::new(&g, rate)));
            (batch, frame)
        };
        for e in effects {
            let _ = room.effects.send(e);
        }
        if let Some(frame) = frame {
            room.frames.send_replace(frame);
        }
        let us = t.elapsed().as_micros();
        cost += us;
        peak = peak.max(us);
        if start.elapsed().as_secs() >= 5 {
            let hz = ticks as f64 / start.elapsed().as_secs_f64();
            rate = (hz * 100.).round() as u16;
            info!(
                room = room.mode,
                players = room.game.lock().unwrap().count(),
                hz = rate as f64 / 100.,
                mean_us = cost / ticks as u128,
                peak_us = peak,
                "simulation"
            );
            start = Instant::now();
            ticks = 0;
            cost = 0;
            peak = 0;
        }
        if next.elapsed() > Duration::from_millis(250) {
            next = Instant::now()
        }
        std::thread::sleep(next.saturating_duration_since(Instant::now()));
    }
}
async fn send(ws: &mut WebSocket, b: impl Into<axum::body::Bytes>) -> Option<()> {
    timeout(
        Duration::from_millis(800),
        ws.send(Message::Binary(b.into())),
    )
    .await
    .ok()?
    .ok()
}
async fn session(mut ws: WebSocket, host: Host) -> Option<()> {
    let Message::Binary(b) = timeout(Duration::from_secs(7), ws.recv())
        .await
        .ok()??
        .ok()?
    else {
        return None;
    };
    let Some((side, name)) = hello(&b) else {
        return send(&mut ws, vec![255, 1]).await;
    };
    let r = host[side.min(1) as usize].clone();
    let seat = r.game.lock().unwrap().join(name, side);
    let id = match seat {
        Ok(id) => id,
        Err(reason) => return send(&mut ws, vec![255, reason]).await,
    };
    let _seat = Seat(r.clone(), id);
    info!(room = r.mode, id, side, "joined");
    let mut effects = r.effects.subscribe();
    let mut frames = r.frames.subscribe();
    let mut stop = r.stop.subscribe();
    send(&mut ws, vec![129, id as u8, 64, r.fps as u8]).await?;
    let mut encoder = Encoder::default();
    let mut heartbeat = interval(Duration::from_secs(1));
    let mut last = Instant::now();
    let mut ping = None;
    let mut nonce = 0u32;
    let mut tokens = 96f32;
    let mut refill = last;
    loop {
        tokio::select! {
            _ = stop.changed() => break,
            _ = heartbeat.tick() => {
                if last.elapsed() > Duration::from_secs(8) { break }
                if ping.is_none() {
                    nonce = nonce.wrapping_add(1);
                    let mut packet = vec![130];
                    packet.extend(nonce.to_le_bytes());
                    ping = Some(Instant::now());
                    send(&mut ws, packet).await?;
                }
            },
            frame = frames.changed() => {
                frame.ok()?;
                let f = frames.borrow_and_update().clone();
                send(&mut ws, encoder.encode(&f, id)).await?;
            },
            fx = effects.recv() => match fx {
                Ok(notice) => {
                    if let Some(e) = notice.for_seat(id) {
                        send(&mut ws, event(&e)).await?
                    }
                },
                Err(broadcast::error::RecvError::Lagged(_)) => effects = r.effects.subscribe(),
                Err(_) => break
            },
            msg = ws.recv() => {
                tokens = (tokens + refill.elapsed().as_secs_f32() * 90.).min(96.) - 1.;
                refill = Instant::now();
                if tokens < 0. { break }
                let Message::Binary(b) = msg?.ok()? else { break };
                if b.len() == 5 && b[0] == 3 && b[1..] == nonce.to_le_bytes() {
                    let sent = ping.take()?;
                    last = Instant::now();
                    let ms = sent.elapsed().as_millis().min(999) as u16;
                    r.game.lock().unwrap().players[id].as_mut()?.stats.ping = ms;
                } else if let Some(map) = vote(&b) {
                    r.game.lock().unwrap().vote(id, map)
                } else {
                    let cmd = input(&b)?;
                    if !r.game.lock().unwrap().players[id].as_mut()?.enqueue(cmd) { break }
                }
            }
        }
    }
    None
}
async fn connect(State(host): State<Host>, ws: WebSocketUpgrade) -> Response {
    let Ok(guard) = host[0].limit.clone().try_acquire_owned() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    ws.max_message_size(64)
        .max_frame_size(64)
        .write_buffer_size(0)
        .max_write_buffer_size(16384)
        .on_upgrade(move |socket| async move {
            let _guard = guard;
            session(socket, host).await;
        })
}
async fn files(uri: Uri, request: HeaderMap) -> Response {
    let path = uri.path().trim_start_matches('/');
    let Some((mime, tag, data)) = asset(if path.is_empty() { "index.html" } else { path }) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    // Vite names everything under assets/ by content hash. Other files revalidate.
    let cache = if path.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    let headers = [
        ("content-type", mime),
        ("x-content-type-options", "nosniff"),
        ("cache-control", cache),
        ("etag", tag),
    ];
    let known = request
        .get("if-none-match")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            v.split(',')
                .any(|t| t.trim().trim_start_matches("W/") == tag)
        });
    if known {
        (StatusCode::NOT_MODIFIED, headers).into_response()
    } else {
        (headers, data).into_response()
    }
}
pub async fn run() {
    tracing_subscriber::fmt()
        .with_target(false)
        .with_ansi(false)
        .init();
    let address: SocketAddr = std::env::var("DUST_BIND")
        .unwrap_or("0.0.0.0:8080".into())
        .parse()
        .expect("DUST_BIND must be ip:port");
    let fps: u32 = std::env::var("DUST_SNAPSHOTS")
        .unwrap_or("32".into())
        .parse()
        .expect("DUST_SNAPSHOTS must be 20..32");
    assert!((20..=32).contains(&fps));
    let first = std::env::var("DUST_MAP").unwrap_or(MAPS[0].name.clone());
    let map = MAPS
        .iter()
        .position(|m| m.name.eq_ignore_ascii_case(first.trim()))
        .expect("DUST_MAP must be Sirocco or Khamsin");
    let listener = TcpListener::bind(address)
        .await
        .expect("Unable to bind DUST_BIND");
    let port = listener.local_addr().unwrap().port();
    println!(
        "\nDUSTLINE  /  {}  /  Free-for-all and team deathmatch\n16 players per room   300 seconds   64 Hz   {fps} snapshots/s",
        MAPS.each_ref().map(|m| m.name.as_str()).join(" and ")
    );
    if address.ip().is_unspecified() || address.ip().is_loopback() {
        println!("Local URL  http://localhost:{port}")
    }
    if !address.ip().is_unspecified() {
        println!("Bound URL  http://{address}")
    } else {
        for i in if_addrs::get_if_addrs().unwrap_or_default() {
            if !i.is_loopback() && i.ip().is_ipv4() == address.ip().is_ipv4() {
                println!("LAN URL    http://{}", SocketAddr::new(i.ip(), port))
            }
        }
    }
    println!("Press Ctrl+C to stop\n");
    let stop = watch::channel(false).0;
    let limit = Arc::new(Semaphore::new(64));
    let host: Host = ["ffa", "teams"].map(|mode| {
        let mut game = Game::default();
        game.map = map;
        game.seed = RandomState::new().hash_one(mode) as u32 | 1;
        Room {
            game: Arc::new(Mutex::new(game)),
            frames: watch::channel(Default::default()).0,
            effects: broadcast::channel(512).0,
            stop: stop.clone(),
            limit: limit.clone(),
            fps,
            mode,
        }
    });
    let workers = host
        .clone()
        .map(|room| std::thread::spawn(move || simulate(room)));
    let app = Router::new()
        .route("/ws", get(connect))
        .route(
            "/ws/status",
            get(|State(host): State<Host>| async move {
                let [(free, map, _), (_, arena, sides)] = host.each_ref().map(|r| {
                    let g = r.game.lock().unwrap();
                    (
                        g.count() as u8,
                        g.map as u8,
                        [1, 2].map(|t| g.side(t) as u8),
                    )
                });
                vec![128, free, map, arena, sides[0], sides[1]]
            }),
        )
        .fallback(get(files))
        .with_state(host);
    let signal = stop.clone();
    let server = axum::serve(
        listener.tap_io(|io| {
            let _ = io.set_nodelay(true);
        }),
        app,
    )
    .with_graceful_shutdown(async move {
        let _ = tokio::signal::ctrl_c().await;
        signal.send_replace(true);
    });
    let result = server.await;
    stop.send_replace(true);
    for worker in workers {
        worker.join().unwrap()
    }
    result.unwrap();
}
