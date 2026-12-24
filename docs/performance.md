# Measurements and limits

## Test environment

Windows x64 build 10.0.26300, Core i7-12650H, Intel UHD Graphics via ANGLE D3D11, Chrome 159 headless, Node 26.13, Rust 1.100.1 Windows GNU release build. Tests ran on one machine on 18 December 2026 local time. Load connections use the same input encoder and state decoder as the game. They follow fixed input patterns with no target selection or AI.

## Packaged server

The table gives per-player WebSocket payload measurements for three 15-second, 16-connection runs. Rate estimates use observed ticks and snapshots over arrival time, so short-window estimates can be slightly above or below the configured frequency. Decimal kB/s excludes TCP, IP and WebSocket framing. Send counts include input bytes. Receive counts include state and effects and a short drain after input stops.

| Network and snapshot target | Observed Hz | Snapshots/s | Receive kB/s | Send kB/s | RTT median / p95 ms | Input ack median / p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Loopback 32 | 64.02 | 32.01 | 11.71 | 0.768 | 0 / 2 | 16.1 / 21.8 |
| Host's Wi-Fi adapter address 24 | 64.01 | 24.01 | 9.48 | 0.767 | 0 / 1 | 28.1 / 32.2 |
| Impaired loopback 32 | 64.10 | 32.05 | 12.24 | 0.763 | 94 / 112 | 134.5 / 164.9 |

RTT is the latest server heartbeat sampled at snapshot arrival and rounded down to whole milliseconds. A zero means below measurement resolution. The acknowledgment sample measures the time from generating the exact echoed command to receiving the state containing it. It includes queueing, simulation and snapshot scheduling and omits intermediate commands that never appear as the latest acknowledgment.

The impairment tool schedules an ordered 30–50 ms delay in each direction with payload limits of 1,800 B/s upstream and 16,000 B/s downstream. One reader pauses for 2.2 s. Another stops sending input for 1.35 s. All 16 connections remained open and recovered acknowledgments to within eight commands of the final sequence. The test recorded 1,264 shots and six eliminations. This tests application delay and backpressure, not packet loss at a router. Delayed confirmations are noticeable at this latency.

An earlier 311-second, 16-connection cycle captured 13,793 shots and 113 eliminations, 64.000 Hz, 31.994 snapshots/s and 10.69 kB/s received per player. All clients saw final rankings and a fresh round with cleared scores. The maximum measured processing time in one five-second window reached 32.731 ms against a 15.625 ms tick budget. The worker now moves network notifications outside the simulation lock and uses two Tokio workers. In the final short default run, the three five-second windows averaged 46–54 µs of work per tick, peaking at 687 µs. Peak processing during the 24 Hz test was 1.954 ms. The scheduler can still stall under host contention. The console reports processing elapsed time including lock acquisition, separate from tick frequency.

On 23 December 2026 the same tool filled both rooms at once, 32 connections, for 15 seconds on this machine. Each room held 64.0 Hz and 32 snapshots/s with 11.85 kB/s received per player and an input ack of 14.2 / 19.3 ms (median / p95). The two rooms averaged 137–217 µs of work per tick with one 16.6 ms peak during the first window. With the impairment enabled both rooms stayed above 64 Hz and every connection recovered.

## Browser

Two isolated Chrome contexts and 14 synthetic connections played on the packaged server. The foreground browser used 1366 × 768 at 100% scale and high shadows. A four-second requestAnimationFrame sample after warmup measured **144.2 FPS**, 6.9 ms median and 7.2 ms p95 frame interval. This is a short sample on one GPU with a mixture of views, including a death and respawn. The initial render and shader setup produced a 184.6 ms peak during the first second. The test drives walking, jumping, crouching, rifle fire, reload, switching to pistol and knife, Tab standings and disconnection. See the [test commands](../README.md#tests-and-profiling) to repeat it.

The packaged browser run continued for the full round. All 16 rows were displayed, including a shared third rank. The eight-second results phase ended with a new match and every player's kills and deaths reset to zero. While all 16 clients were present, the largest observed tick processing time in this run was 6.212 ms. The test suite also passed 11 Rust and five Node tests, including bounded rewind, live binary compatibility, clock transitions and a grid traversal connecting every spawn.

## Known limitations

- A physical second PC, wireless contention, 16 simultaneous GPU-rendered clients, non-Windows builds and browsers other than Chrome were not tested. The local adapter test reaches the host through its own interface address. External LAN RTT and firewall access remain unverified.
- The timer is exact in simulation ticks. Host suspension or a severe stall can extend wall-clock duration. Background tabs can throttle input and rendering. WebSocket's ordered delivery can delay fresh updates behind older bytes already in the transport.
- Local prediction uses JavaScript numbers while Rust uses f32. Small discrepancies can arise near collision thresholds. Static world collision is shared. Players can pass through one another after spawning. Hit regions use axis-aligned boxes, so visible limbs are approximate.
- A disconnected player rejoins with new stats. Nicknames are display text and are not unique. The game is intended for trusted LAN sessions. Anyone on the listening network can join. There is no authentication or TLS. Modified clients are not told about opponents out of sight, but nothing detects help with aiming.
- The synthesized sound timing and performance were exercised by browser automation. Subjective mix, competitive balance and maps under coordinated human play still need multiplayer playtesting.
