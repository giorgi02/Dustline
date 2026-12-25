//! Decides what each player is told about the others, so that a modified client has nothing to look at behind a wall.
use crate::{game::*, world::*};

/// Every viewer is checked once in this many ticks, half of the room in each.
const TURN: usize = 2;
/// Checks for which an opponent stays known after the last one that found a line.
const HOLD: u8 = 8;
/// How far around a body and around the eyes a line may end and start. It covers the movement until a client
/// draws the state, so that nobody appears out of thin air at a corner. Clients draw themselves in the present
/// but the others four ticks in the past, so the viewer needs more.
const BODY: f32 = 0.9;
const EYES: f32 = 1.3;
/// Metres at which the steps and the handling of an unseen player are still sent.
const EAR: f32 = 20.;
/// Unseen positions are rounded to a grid of this many metres.
const GRID: f32 = 2.;
/// The part of a cloud that surely hides what is behind it, and the height of its middle, as shares of its radius.
const WIDE: f32 = 0.7;
const TALL: f32 = 0.6;
const RISE: f32 = 0.36;

/// What the viewers know of each other: checks left until an opponent is forgotten.
#[derive(Default)]
pub struct Sight {
    holds: [[u8; N]; N],
    lives: [u16; N],
}
/// An effect with the seats that receive it, and those that may know exactly where it starts and ends.
#[derive(Clone, Copy)]
pub struct Notice {
    event: Event,
    to: u16,
    start: u16,
    end: u16,
}
impl Notice {
    /// The effect as told to one seat. Info bits 3 and 4 mark a rounded start and end.
    pub fn for_seat(&self, id: usize) -> Option<Event> {
        let has = |mask: u16| mask >> id & 1 != 0;
        let mut e = self.event;
        if !has(self.start) {
            e.start = rough(e.start);
            e.info |= 8
        }
        if !has(self.end) {
            e.end = rough(e.end);
            e.info |= 16
        }
        has(self.to).then_some(e)
    }
}
fn rough([x, y, z]: V) -> V {
    [(x / GRID).round() * GRID, y.round(), (z / GRID).round() * GRID]
}
/// Points to the four sides and above, as far as walls allow.
fn around(map: &Map, o: V, reach: f32) -> [V; 5] {
    [
        [1., 0., 0.],
        [-1., 0., 0.],
        [0., 0., 1.],
        [0., 0., -1.],
        [0., 1., 0.],
    ]
    .map(|d: V| {
        let free = (map.trace(o, d) - 0.2).clamp(0., if d[1] > 0. { 0.9 } else { reach });
        std::array::from_fn(|i| o[i] + d[i] * free)
    })
}
/// Whether the line between two points passes through the heart of a cloud.
fn veiled(clouds: &[V], a: V, b: V) -> bool {
    let r = R.weapons[4].range;
    let size = [r * WIDE, r * TALL, r * WIDE];
    clouds.iter().any(|c| {
        let o: V = std::array::from_fn(|i| (a[i] - c[i]) / size[i]);
        let d: V = std::array::from_fn(|i| (b[i] - a[i]) / size[i]);
        let dot = |a: V, b: V| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        let t = (-dot(o, d) / dot(d, d).max(1e-6)).clamp(0., 1.);
        length(std::array::from_fn(|i| o[i] + d[i] * t)) < 1.
    })
}
impl Game {
    /// Whether a seat may know where another player is.
    pub fn sees(&self, id: usize, other: usize) -> bool {
        id == other
            || self.sight.holds[id][other] > 0
            || matches!((&self.players[id], &self.players[other]), (Some(a), Some(b)) if a.stats.allied(&b.stats))
    }
    /// Looks for lines of sight between opponents, and to grenades in flight.
    pub fn look(&mut self) {
        let map = &MAPS[self.map];
        let mut fresh = 0u16;
        for i in 0..N {
            let life = self.players[i].as_ref().map_or(0, |p| p.life);
            if self.sight.lives[i] != life {
                self.sight.lives[i] = life;
                self.sight.holds[i] = [0; N];
                self.sight.holds.iter_mut().for_each(|h| h[i] = 0);
                fresh |= 1 << i
            }
        }
        // A cloud hides once it is full and until it thins out.
        let clouds: Vec<V> = self
            .nades
            .iter()
            .filter(|n| n.open && (64..R.throw.cloud - 128).contains(&n.age))
            .map(|n| [n.p[0], n.p[1] + RISE * R.weapons[4].range, n.p[2]])
            .collect();
        let bodies = self.players.each_ref().map(|q| {
            let q = q.as_ref().filter(|q| q.hp != 0)?;
            let [x, y, z] = q.body.p;
            // At the height of the head, where most show first over a wall, and of the legs.
            let [a, b, c, d, e] = around(map, [x, y + 1.72, z], BODY);
            let [f, g, h, i, _] = around(map, [x, y + 0.4, z], BODY);
            Some([[x, y + 1.72, z], [x, y + 1., z], [x, y + 0.1, z], a, b, c, d, e, f, g, h, i])
        });
        for i in 0..N {
            let Some(p) = &self.players[i] else { continue };
            let turn = (self.tick as usize + i) % TURN == 0;
            if !turn && fresh == 0 {
                continue;
            }
            // Crouching and standing up take no time.
            let [o, low] = [false, true].map(|duck| eye(p.body.p, duck));
            // The longer the way to the client, the further the viewer has moved on.
            let reach = (EYES + p.stats.ping as f32 * 0.01).min(2.6);
            let [a, b, c, d, e] = around(map, o, reach);
            let eyes = [o, low, a, b, c, d, e];
            let open = |points: &[V]| {
                let mut last = 0;
                points.iter().any(|&b| {
                    eyes.iter()
                        .any(|&a| !map.blocked(a, b, &mut last) && !veiled(&clouds, a, b))
                })
            };
            for j in 0..N {
                let new = (fresh >> i | fresh >> j) & 1 != 0;
                // The fallen are not looked for. Whoever saw them fall still does.
                let Some(body) = &bodies[j] else { continue };
                let q = self.players[j].as_ref().unwrap();
                if i == j || !(turn || new) || p.stats.allied(&q.stats) {
                    continue;
                }
                let hold = &mut self.sight.holds[i][j];
                *hold = if open(body) { HOLD } else { hold.saturating_sub(1) }
            }
            for n in &mut self.nades {
                if turn && n.seen >> i & 1 == 0 && open(&[n.p]) {
                    n.seen |= 1 << i
                }
            }
        }
        for k in 0..self.nades.len() {
            let n = self.nades[k];
            if n.open {
                self.nades[k].seen = u16::MAX
            } else if n.age <= 1 {
                // It leaves a hand that some can see.
                self.nades[k].seen |= self.mask(|i| self.sees(i, n.owner))
            }
        }
    }
    fn mask(&self, test: impl Fn(usize) -> bool) -> u16 {
        (0..N).filter(|&i| self.players[i].is_some() && test(i)).fold(0, |m, i| m | 1 << i)
    }
    /// The players each seat is told about.
    pub fn shown(&self) -> [u16; N] {
        std::array::from_fn(|i| self.mask(|j| self.sees(i, j)))
    }
    /// The effects of this tick with who learns how much of them.
    pub fn notices(&self) -> Vec<Notice> {
        self.events.iter().map(|e| self.notice(*e)).collect()
    }
    fn notice(&self, mut event: Event) -> Notice {
        // The feed names the weapon, which depends on a fighter the reader may not see.
        if event.info & 2 != 0 && matches!(event.kind, 1 | 7 | 9) {
            event.info |= self.players[event.actor as usize].as_ref().map_or(0, |p| p.figure) << 5
        }
        let e = &event;
        let (actor, victim) = (e.actor as usize, e.victim as usize);
        let gun = e.kind == 1 && e.weapon < 2;
        // Explosions, bouncing grenades and opening smoke belong to a place and not to a player.
        let place = (8..=11).contains(&e.kind);
        let by = self.mask(|i| place || self.sees(i, actor));
        let hit = self.mask(|i| victim >= N || self.sees(i, victim));
        let own = 1 << actor | if victim < N { 1 << victim } else { 0 };
        let near = self.mask(|i| length(sub(e.start, self.players[i].as_ref().unwrap().body.p)) <= EAR);
        let to = if victim < N && e.info & 2 != 0 {
            // Everyone reads about an elimination.
            u16::MAX
        } else if e.kind == 9 {
            own | hit
        } else if gun || place {
            u16::MAX
        } else {
            own | by | near
        };
        let end = if gun || e.kind == 9 {
            hit | 1 << actor
        } else {
            by & hit | own
        };
        if event.info & BLOCKED != 0 {
            // It hurt nobody. The victim only served to tell who may know the exact place.
            event.victim = NONE
        }
        Notice {
            event,
            to,
            start: by,
            end,
        }
    }
}
