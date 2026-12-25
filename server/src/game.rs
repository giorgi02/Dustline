use crate::{loot::Loot, nade::*, sight::Sight, world::*};
use std::{collections::VecDeque, f32::consts::FRAC_PI_2, sync::Arc};

pub const N: usize = 16;
/// Seats per team. Two full teams fill the room.
pub const SIDE: usize = N / 2;
pub const NONE: u8 = 255;
pub const ROUND: u32 = 300 * 64;
pub const BREAK: u32 = 8 * 64;
pub const RESPAWN: u32 = 2 * 64;
/// Backlog score at which the server retires surplus commands, 16 ticks if it never empties.
const TRIM: u8 = 16;
/// Taps that survive when their command is retired: jump, fire, reload and slash.
const TAPS: u16 = 16 | FIRE | RELOAD | SLASH;
/// Marks an effect that met a player who cannot be hurt yet.
pub const BLOCKED: u8 = 64;
/// Spawn score of a team's own half. Nearby opponents outweigh it during a round, never at its start.
const HOME: f32 = 8.;
const OPENING: f32 = 1000.;

#[derive(Clone, Default)]
pub struct Stats {
    pub name: Arc<str>,
    pub kills: u16,
    pub deaths: u16,
    pub ping: u16,
    /// 0 in a free-for-all, otherwise 1 or 2.
    pub team: u8,
}
impl Stats {
    pub fn allied(&self, other: &Stats) -> bool {
        self.team != 0 && self.team == other.team
    }
    pub fn beats(&self, other: &Stats) -> bool {
        self.kills > other.kills || (self.kills == other.kills && self.deaths < other.deaths)
    }
}
#[derive(Default, Clone, Copy)]
pub struct Guns {
    pub slot: u8,
    pub ammo: [u8; SLOTS],
    pub reserve: [u8; SLOTS],
    pub delay: u8,
    pub reload: u8,
    pub recoil: f32,
    pub held: bool,
    pub want: bool,
    /// A grenade held ready to throw: 0 none, 1 far, 2 a lob. Still set in the tick of the throw.
    pub prime: u8,
}
/// Clouds a room can hold. The oldest makes way for a new one.
const CLOUDS: usize = 10;
/// The knife slashes with the secondary button. The primary one wins.
fn slashes(slot: u8, cmd: Input) -> bool {
    slot == 2 && cmd.flags & (FIRE | SLASH) == SLASH
}
impl Guns {
    fn fresh() -> Self {
        Self {
            ammo: R.weapons.each_ref().map(|w| w.mag),
            reserve: R.weapons.each_ref().map(|w| w.reserve),
            ..Self::default()
        }
    }
    fn update(&mut self, cmd: Input) -> u8 {
        self.delay = self.delay.saturating_sub(1);
        self.recoil = (self.recoil - 0.0019).max(0.);
        let down = cmd.flags & FIRE != 0;
        // The pistol needs a fresh press. One made during its cooldown waits for the slide.
        self.want = self.slot == 1 && (self.want || (down && !self.held));
        self.held = down;
        if self.delay > 0 {
            self.prime = 0
        }
        // A grenade that is spent cannot be drawn.
        let there = cmd.weapon < 3 || self.ammo[cmd.weapon as usize] > 0;
        if cmd.weapon != self.slot && self.delay == 0 && there {
            self.slot = cmd.weapon;
            self.reload = 0;
            self.delay = R.switch;
            self.recoil = 0.;
            self.want = false;
            self.prime = 0;
            return 3;
        }
        let i = self.slot as usize;
        let w = &R.weapons[i];
        if self.reload > 0 {
            self.want = false;
            self.reload -= 1;
            if self.reload == 0 {
                let take = (w.mag - self.ammo[i]).min(self.reserve[i]);
                self.ammo[i] += take;
                self.reserve[i] -= take
            }
            return 0;
        }
        if self.delay > 0 {
            return 0;
        }
        // A grenade is readied by either button and thrown when both are up. Once pressed, the primary one wins.
        if i > 2 {
            if self.ammo[i] == 0 {
                return 0;
            }
            if cmd.flags & (FIRE | SLASH) != 0 {
                self.prime = if down || self.prime == 1 { 1 } else { 2 };
                return 0;
            }
            if self.prime == 0 {
                return 0;
            }
            self.ammo[i] -= 1;
            self.delay = w.interval;
            return 1;
        }
        let slash = slashes(self.slot, cmd);
        let attack = if i == 1 { self.want } else { down || slash };
        self.want = false;
        if i != 2
            && (cmd.flags & RELOAD != 0 || self.ammo[i] == 0)
            && self.ammo[i] < w.mag
            && self.reserve[i] > 0
        {
            self.reload = w.reload;
            return 2;
        }
        if attack && (i == 2 || self.ammo[i] > 0) {
            if i != 2 {
                self.ammo[i] -= 1
            }
            self.delay = if slash { R.slash.interval } else { w.interval };
            return 1;
        }
        0
    }
}
/// How a player was eliminated, as told to them until they respawn.
#[derive(Clone, Copy)]
pub struct Fall {
    pub by: u8,
    /// The fighter drawn for that player's life, which names the weapon.
    pub figure: u8,
    pub weapon: u8,
    pub head: bool,
    /// Whole metres between the two players, at least one.
    pub metres: u8,
}
/// A knife attack under way. It ends at the first opponent it touches.
#[derive(Clone, Copy)]
struct Strike {
    slash: bool,
    age: u8,
    /// How long the latest command was queued.
    wait: u8,
    /// Whether it has already hit a wall.
    scraped: bool,
}
#[derive(Default)]
pub struct Player {
    pub stats: Stats,
    pub body: Body,
    pub guns: Guns,
    pub hp: u8,
    /// The tick of the last wound.
    pub hurt: u32,
    pub wake: u32,
    pub fall: Option<Fall>,
    /// Ticks left for which nothing hurts this player.
    pub shield: u32,
    /// The map this player wants next, an index into MAPS. Only set during the results.
    pub vote: Option<usize>,
    pub input: Input,
    pub life: u16,
    /// The fighter drawn for this life in a free-for-all. Always 0 in a team, which has its own.
    pub figure: u8,
    /// Pending commands with the number of ticks each has waited.
    pub queue: VecDeque<(Input, u8)>,
    pub last: u32,
    idle: u8,
    foot: f32,
    history: VecDeque<Body>,
    /// Ticks the grounded body waited for a late command, repaid as extra steps.
    credit: u8,
    /// Score of recent ticks that ended with commands left over, and the fewest left.
    steady: u8,
    slack: u8,
    /// Command and body behind the latest shot, and how long that command was queued.
    shot: (Input, Body, u8),
    strike: Option<Strike>,
    /// A grenade about to leave the hand: ticks left, whether it is smoke and whether it is lobbed.
    toss: Option<(u8, bool, bool)>,
}
impl Player {
    pub fn enqueue(&mut self, i: Input) -> bool {
        let ahead = i.seq.wrapping_sub(self.last);
        if !(1..=4096).contains(&ahead) {
            return false;
        }
        self.last = i.seq;
        self.queue.push_back((i, 0));
        if self.queue.len() > 6 {
            let taps = self.queue.pop_front().unwrap().0.flags & TAPS;
            self.queue[0].0.flags |= taps
        }
        true
    }
    fn pose(&self, ping: u16, wait: u8) -> Body {
        // The shooter saw this pose four interpolation ticks and one round trip before
        // the command ran, plus its time in the queue. Bounded to 156 ms.
        let age = (4 + (ping as usize * 64 + 500) / 1000 + wait as usize).min(10);
        self.history
            .iter()
            .rev()
            .nth(age)
            .copied()
            .unwrap_or_else(|| self.history.front().copied().unwrap_or(self.body))
    }
}
#[derive(Clone, Copy, Default)]
pub struct Event {
    pub kind: u8,
    pub actor: u8,
    pub weapon: u8,
    pub victim: u8,
    pub info: u8,
    pub start: V,
    pub end: V,
}
pub struct Game {
    pub tick: u32,
    pub remaining: u32,
    pub players: [Option<Player>; N],
    pub results: Option<[Option<Stats>; N]>,
    pub events: Vec<Event>,
    /// Eliminations per team this round. Kept apart from players, who may leave.
    pub score: [u16; 2],
    /// Index into MAPS. The map chosen by `next` loads when a new round starts.
    pub map: usize,
    pub nades: Vec<Nade>,
    pub loot: Vec<Loot>,
    pub sight: Sight,
    /// Numbers lives, grenades and loot.
    pub serial: u16,
    /// State of the random generator. Must not be zero.
    pub seed: u32,
}
impl Default for Game {
    fn default() -> Self {
        assert_eq!(R.hz, 64);
        Self {
            tick: 0,
            remaining: ROUND,
            players: Default::default(),
            results: None,
            events: Vec::with_capacity(48),
            score: [0; 2],
            map: 0,
            nades: vec![],
            loot: vec![],
            sight: Sight::default(),
            serial: 0,
            seed: 0x97acde43,
        }
    }
}
fn random(seed: &mut u32) -> f32 {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 17;
    *seed ^= *seed << 5;
    (*seed as f32 / u32::MAX as f32) * 2. - 1.
}
fn target(o: V, d: V, b: Body) -> (f32, bool) {
    let [x, y, z] = b.p;
    let h = y + height(b.duck);
    let head = ray(
        o,
        d,
        [x - 0.188, h - 0.38, z - 0.188],
        [x + 0.188, h, z + 0.188],
    );
    let body = ray(
        o,
        d,
        [x - 0.31, y, z - 0.29],
        [x + 0.31, h - 0.38, z + 0.29],
    );
    (head.min(body), head < body)
}
/// How far along its line a blade meets a body, and the point of the body it meets.
fn touch(o: V, d: V, reach: f32, b: Body) -> Option<(f32, V)> {
    let [x, y, z] = b.p;
    let w = R.blade.width;
    let min = [x - 0.31, y, z - 0.29];
    let max = [x + 0.31, y + height(b.duck), z + 0.29];
    // The line starts at the eyes but the arm hangs below them, so the blade also meets a lower body.
    let top = max[1] + w + R.blade.drop;
    let t = ray(o, d, min.map(|a| a - w), [max[0] + w, top, max[2] + w]);
    let ahead = (x - o[0]) * d[0] + (z - o[2]) * d[2] >= 0.;
    (ahead && t <= reach - w)
        .then(|| (t, std::array::from_fn(|i| (o[i] + d[i] * t).clamp(min[i], max[i]))))
}
impl Game {
    pub fn count(&self) -> usize {
        self.players.iter().flatten().count()
    }
    pub fn side(&self, team: u8) -> usize {
        let members = self.players.iter().flatten();
        members.filter(|p| p.stats.team == team).count()
    }
    /// Seats a player or returns the refusal code to send, 2 room full or 3 team full.
    pub fn join(&mut self, name: String, team: u8) -> Result<usize, u8> {
        let id = self.players.iter().position(Option::is_none).ok_or(2)?;
        if team != 0 && self.side(team) >= SIDE {
            return Err(3);
        }
        self.players[id] = Some(Player {
            stats: Stats {
                name: name.into(),
                team,
                ..Default::default()
            },
            queue: VecDeque::with_capacity(7),
            history: VecDeque::with_capacity(11),
            ..Default::default()
        });
        self.spawn(id, HOME);
        if self.results.is_some() {
            // Wait at a spawn point for the next round. Life 0 tells clients not to draw a body.
            let p = self.players[id].as_mut().unwrap();
            p.hp = 0;
            p.life = 0
        }
        Ok(id)
    }
    pub fn leave(&mut self, id: usize) {
        self.players[id] = None;
        self.nades.retain(|n| n.owner != id);
        if self.count() == 0 {
            self.remaining = ROUND;
            self.results = None;
            self.score = [0; 2];
            self.loot.clear()
        }
    }
    /// Takes or replaces a player's vote for the next map. Votes only count during the results.
    pub fn vote(&mut self, id: usize, map: usize) {
        if let (Some(_), Some(p)) = (&self.results, &mut self.players[id]) {
            p.vote = Some(map)
        }
    }
    pub fn votes(&self) -> [u8; MAPS_LEN] {
        let mut votes = [0; MAPS_LEN];
        for map in self.players.iter().flatten().filter_map(|p| p.vote) {
            votes[map] += 1
        }
        votes
    }
    /// The map with the most votes. The rotation decides between equals, so without votes it goes on.
    pub fn next(&self) -> usize {
        let votes = self.votes();
        let rotation = (1..=MAPS_LEN).map(|i| (self.map + i) % MAPS_LEN);
        // The last of several maxima is taken, so the first in the rotation has to come last.
        rotation.rev().max_by_key(|&map| votes[map]).unwrap()
    }
    fn spawn(&mut self, id: usize, home: f32) {
        let mut best = f32::NEG_INFINITY;
        let mut pos = None;
        let map = &MAPS[self.map];
        let own = &self.players[id].as_ref().unwrap().stats;
        for &spot in map.spawns() {
            if !map.clear(spot, R.height) {
                continue;
            }
            let mut score = random(&mut self.seed) * 1.4;
            // Teams start from opposite halves of the map.
            if (own.team == 1 && spot[2] <= 0.) || (own.team == 2 && spot[2] >= 0.) {
                score += home
            }
            let mut nearest = 35f32;
            let o = eye(spot, false);
            for p in self.players.iter().flatten().filter(|p| p.hp != 0) {
                let delta = sub(eye(p.body.p, p.body.duck), o);
                let dist = length(delta);
                if dist < 1.3 {
                    score = f32::NEG_INFINITY;
                    break;
                }
                if own.allied(&p.stats) {
                    continue;
                }
                nearest = nearest.min(dist);
                if map.trace(o, delta) >= 1. {
                    score -= (25. - dist).max(3.)
                }
            }
            score += nearest.min(19.);
            if score > best {
                best = score;
                pos = Some(spot)
            }
        }
        let p = self.players[id].as_mut().unwrap();
        let Some(pos) = pos else { return };
        // Life 0 is reserved for players who wait for their first round.
        self.serial = self.serial.wrapping_add(1).max(1);
        p.life = self.serial;
        p.figure = (p.stats.team == 0 && random(&mut self.seed) > 0.) as u8;
        p.hp = 100;
        p.wake = 0;
        p.fall = None;
        p.shield = R.shield;
        p.guns = Guns::fresh();
        p.body = Body {
            p: pos,
            ground: true,
            ..Default::default()
        };
        p.input = Input {
            yaw: pos[0].atan2(pos[2]),
            seq: p.last,
            ..Default::default()
        };
        p.queue.clear();
        p.history.clear();
        p.history.push_back(p.body);
        p.foot = 0.;
        p.credit = 0;
        p.steady = 0;
        p.strike = None;
        p.toss = None;
    }
    pub fn step(&mut self) {
        self.advance();
        self.look()
    }
    fn advance(&mut self) {
        self.tick = self.tick.wrapping_add(1);
        self.events.clear();
        if self.count() == 0 {
            return;
        }
        self.remaining -= 1;
        if self.remaining == 0 {
            if self.results.is_some() {
                self.map = self.next();
                self.results = None;
                self.score = [0; 2];
                self.remaining = ROUND;
                for p in self.players.iter_mut().flatten() {
                    p.hp = 0;
                    p.vote = None;
                    p.stats.kills = 0;
                    p.stats.deaths = 0
                }
                for id in 0..N {
                    if self.players[id].is_some() {
                        self.spawn(id, OPENING)
                    }
                }
            } else {
                self.results = Some(
                    self.players
                        .each_ref()
                        .map(|p| p.as_ref().map(|p| p.stats.clone())),
                );
                self.remaining = BREAK;
                self.nades.clear();
                self.loot.clear()
            }
            return;
        }
        if self.results.is_some() {
            return;
        }
        let map = &MAPS[self.map];
        let (mut fire, mut cuts) = (0u16, 0u16);
        for id in 0..N {
            let Some(p) = self.players[id].as_mut() else {
                continue;
            };
            if p.hp == 0 {
                if self.tick == p.wake {
                    self.spawn(id, HOME)
                } else {
                    p.queue.clear();
                    p.steady = 0;
                    p.strike = None;
                    p.toss = None;
                    p.input.seq = p.last;
                    // A player eliminated in the air drops to the ground.
                    if !p.body.ground {
                        p.body.step(
                            Input {
                                flags: 0,
                                ..p.input
                            },
                            p.guns.slot as usize,
                            map,
                        )
                    }
                }
                continue;
            }
            p.shield = p.shield.saturating_sub(1);
            let calm = self.tick.wrapping_sub(p.hurt);
            if p.hp < 100 && calm >= R.heal.wait && (calm - R.heal.wait).is_multiple_of(R.heal.every) {
                p.hp += 1
            }
            // A backlog that never empties only adds latency. The server has already
            // simulated the ticks of its oldest commands, so retire those.
            let mut carry = 0;
            if p.steady >= TRIM {
                p.steady = 0;
                let surplus = (p.slack as usize).max(1);
                for _ in 0..surplus.min(p.queue.len().saturating_sub(1)) {
                    carry |= p.queue.pop_front().unwrap().0.flags & TAPS
                }
            }
            // Repay ticks the body spent waiting by running a second command.
            let turns = if p.queue.len() > 1 && p.credit > 0 {
                2
            } else {
                1
            };
            let (mut action, mut sound) = (0, 0);
            for turn in 0..turns {
                let mut wait = 0;
                let cmd = if let Some((mut i, age)) = p.queue.pop_front() {
                    i.flags |= carry;
                    carry = 0;
                    wait = age;
                    p.idle = 0;
                    p.input = i;
                    i
                } else {
                    p.idle = p.idle.saturating_add(1);
                    Input {
                        // A gap must not let go of a grenade that is held ready.
                        flags: if p.idle <= 3 || p.guns.prime != 0 {
                            p.input.flags & (FIRE | SLASH)
                        } else {
                            0
                        },
                        weapon: p.guns.slot,
                        ..p.input
                    }
                };
                let held = p.guns.held;
                let act = p.guns.update(cmd);
                if p.idle > 0 {
                    // Missing commands do not release the trigger, or a pistol would fire again after a gap.
                    p.guns.held = held
                }
                action = action.max(act);
                let old = p.body;
                // Never suspend gravity while waiting for delayed commands.
                if !p.body.ground || p.idle == 0 || p.idle > 3 {
                    p.body.step(cmd, p.guns.slot as usize, map)
                } else {
                    p.credit = (p.credit + 1).min(3)
                }
                if act == 1 && p.guns.slot == 2 {
                    p.strike = Some(Strike {
                        slash: slashes(2, cmd),
                        age: 0,
                        wait,
                        scraped: false,
                    })
                } else if act == 1 && p.guns.slot > 2 {
                    let slot = p.guns.slot;
                    p.toss = Some((R.throw.wind, slot == 4, p.guns.prime == 2))
                } else if act == 1 {
                    // A second command in this tick must not redirect the shot.
                    p.shot = (cmd, p.body, wait)
                } else if let Some(strike) = &mut p.strike {
                    strike.wait = wait
                }
                if turn > 0 {
                    p.credit -= 1
                }
                if old.ground && !p.body.ground && p.body.v[1] > 0. {
                    sound = 5
                }
                if !old.ground && p.body.ground && old.v[1] < -3. {
                    sound = 6
                }
                // Walking stays silent with every weapon, the knife included.
                if p.body.ground && p.body.speed() > R.weapons[p.guns.slot as usize].speed * 0.6 {
                    p.foot += p.body.speed() / 64.;
                    if p.foot >= 2.3 {
                        sound = 4;
                        p.foot = 0.
                    }
                }
            }
            // Count ticks that end with commands left over. An empty queue only counts
            // against them, so jitter that drains it now and then does not hide a backlog.
            let left = p.queue.len() as u8;
            if left == 0 {
                p.steady = p.steady.saturating_sub(2);
                p.slack = 0
            } else {
                p.slack = if p.steady == 0 {
                    left
                } else {
                    p.slack.min(left)
                };
                p.steady += 1
            }
            for q in p.queue.iter_mut() {
                q.1 = q.1.saturating_add(1)
            }
            if p.history.len() == 11 {
                p.history.pop_front();
            }
            p.history.push_back(p.body);
            let base = Event {
                actor: id as u8,
                weapon: p.guns.slot,
                victim: NONE,
                start: eye(p.body.p, p.body.duck),
                ..Default::default()
            };
            if p.strike.is_some() {
                cuts |= 1 << id
            }
            if action == 1 {
                // Whoever attacks can be hurt again, already in this tick.
                p.shield = 0
            }
            if let Some((left, smoke, lob)) = p.toss {
                p.toss = (left > 1).then(|| (left - 1, smoke, lob));
                if left == 1 {
                    self.serial = self.serial.wrapping_add(1).max(1);
                    let from = eye(p.body.p, p.body.duck);
                    self.nades.push(Nade::throw(
                        self.serial,
                        id,
                        smoke,
                        from,
                        &p.input,
                        lob,
                        p.body.v,
                    ))
                }
            }
            if action == 1 && p.guns.slot < 2 {
                fire |= 1 << id
            } else if action == 1 {
                // The attack keeps the button of its own command, even if a second one ran in this tick.
                let slash = match p.guns.slot {
                    2 => p.strike.is_some_and(|s| s.slash),
                    _ => p.toss.is_some_and(|(_, _, lob)| lob),
                };
                let range = match p.guns.slot {
                    2 if slash => R.slash.range,
                    2 => R.weapons[2].range,
                    _ => 0.,
                };
                let d = heading(p.input.yaw, p.input.pitch);
                self.events.push(Event {
                    kind: 1,
                    info: (slash as u8) << 2,
                    end: std::array::from_fn(|i| base.start[i] + d[i] * range),
                    ..base
                })
            } else if action > 1 {
                self.events.push(Event {
                    kind: action,
                    ..base
                })
            }
            if sound != 0 {
                self.events.push(Event {
                    kind: sound,
                    ..base
                })
            }
        }
        // Resolve all shots from this tick, allowing trades.
        for id in 0..N {
            if fire & (1 << id) != 0 {
                self.shoot(id)
            }
            if cuts & (1 << id) != 0 {
                self.cut(id)
            }
        }
        self.throwables();
        self.collect()
    }
    fn throwables(&mut self) {
        let map = &MAPS[self.map];
        let mut bursts = vec![];
        let events = &mut self.events;
        self.nades.retain_mut(|n| {
            let act = n.step(map);
            let kind = match act {
                Act::Burst => 8,
                Act::Bounce => 10,
                Act::Open => 11,
                Act::Fly | Act::Gone => 0,
            };
            if kind != 0 {
                events.push(Event {
                    kind,
                    actor: n.owner as u8,
                    weapon: 3 + n.smoke as u8,
                    victim: NONE,
                    info: 0,
                    start: n.p,
                    end: n.p,
                })
            }
            if act == Act::Burst {
                bursts.push((n.owner, n.p))
            }
            act != Act::Burst && act != Act::Gone
        });
        let clouds = self.nades.iter().filter(|n| n.open).count();
        if clouds > CLOUDS {
            let oldest = (0..self.nades.len())
                .filter(|&i| self.nades[i].open)
                .max_by_key(|&i| self.nades[i].age);
            self.nades.remove(oldest.unwrap());
        }
        for (owner, p) in bursts {
            self.blast(owner, p)
        }
    }
    /// Hurts everyone near an explosion who is not behind cover, except the thrower's teammates.
    fn blast(&mut self, id: usize, p: V) {
        let map = &MAPS[self.map];
        let w = &R.weapons[3];
        for j in 0..N {
            let Some(q) = &self.players[j] else { continue };
            let thrower = &self.players[id].as_ref().unwrap().stats;
            if q.hp == 0 || q.shield > 0 || (j != id && q.stats.allied(thrower)) {
                continue;
            }
            let ([x, y, z], h) = (q.body.p, height(q.body.duck));
            let near = [0.2, h / 2., h - 0.2]
                .map(|up| [x, y + up, z])
                .into_iter()
                .filter(|&part| map.trace(p, sub(part, p)) >= 1.)
                .map(|part| (length(sub(part, p)), part))
                .min_by(|a, b| a.0.total_cmp(&b.0));
            let Some((dist, part)) = near else { continue };
            let damage = w.damage * (1. - dist / w.range);
            if damage < 1. {
                continue;
            }
            let info = (self.wound(id, j, damage, 3, false) as u8) << 1;
            self.events.push(Event {
                kind: 9,
                actor: id as u8,
                weapon: 3,
                victim: j as u8,
                info,
                start: p,
                end: part,
            })
        }
    }
    fn shielded(&self, id: usize) -> bool {
        self.players[id].as_ref().is_some_and(|p| p.shield > 0)
    }
    /// Takes health from an opponent. Returns true if that eliminates them.
    fn wound(&mut self, id: usize, victim: usize, damage: f32, weapon: u8, head: bool) -> bool {
        let killer = self.players[id].as_ref().unwrap();
        let (from, figure) = (killer.body.p, killer.figure);
        let q = self.players[victim].as_mut().unwrap();
        q.hp = q.hp.saturating_sub(damage.round() as u8);
        q.hurt = self.tick;
        if q.hp != 0 {
            return false;
        }
        q.wake = self.tick.wrapping_add(RESPAWN);
        q.fall = Some(Fall {
            by: id as u8,
            figure,
            weapon,
            head,
            metres: length(sub(q.body.p, from)).round().max(1.) as u8,
        });
        q.stats.deaths += 1;
        self.shed(victim);
        if victim == id {
            return true;
        }
        let stats = &mut self.players[id].as_mut().unwrap().stats;
        stats.kills += 1;
        if stats.team != 0 {
            self.score[stats.team as usize - 1] += 1
        }
        true
    }
    /// Moves a knife attack on by one tick. The blade follows the aim while it is out.
    fn cut(&mut self, id: usize) {
        let map = &MAPS[self.map];
        let p = self.players[id].as_ref().unwrap();
        let Some(mut strike) = p.strike else { return };
        let blade = &R.blade;
        // A stab runs out along the aim and stays there. A slash swings across it from right to left.
        let (damage, reach, side) = if strike.slash {
            let swing = strike.age as f32 / (blade.ticks - 1) as f32 * 2. - 1.;
            (R.slash.damage, R.slash.range, swing * R.slash.arc)
        } else {
            let out = ((strike.age + 1) as f32 / blade.rise as f32).min(1.);
            (R.weapons[2].damage, R.weapons[2].range * out, 0.)
        };
        let o = eye(p.body.p, p.body.duck);
        let d = heading(p.input.yaw + side, p.input.pitch);
        let mut hit: Option<(f32, V, usize)> = None;
        for (j, other) in self.players.iter().enumerate() {
            let Some(q) = other else { continue };
            if j == id || q.hp == 0 || q.stats.allied(&p.stats) {
                continue;
            }
            let Some((t, point)) = touch(o, d, reach, q.pose(p.stats.ping, strike.wait)) else {
                continue;
            };
            // Walls shield whatever part of the body the blade would meet.
            if hit.is_none_or(|h| t < h.0) && map.trace(o, sub(point, o)) >= 1. {
                hit = Some((t, point, j))
            }
        }
        let wall = map.trace(o, d);
        let mut contact = Event {
            kind: 7,
            actor: id as u8,
            weapon: 2,
            victim: NONE,
            info: (strike.slash as u8) << 2,
            start: o,
            end: std::array::from_fn(|i| o[i] + d[i] * wall),
        };
        strike.age += 1;
        let mut next = (strike.age < blade.ticks).then_some(strike);
        if let Some((_, point, victim)) = hit {
            contact.victim = victim as u8;
            contact.end = point;
            contact.info |= if self.shielded(victim) {
                BLOCKED
            } else {
                (self.wound(id, victim, damage, 2, false) as u8) << 1
            };
            self.events.push(contact);
            next = None
        } else if wall <= reach && !strike.scraped {
            self.events.push(contact);
            if let Some(s) = &mut next {
                s.scraped = true
            }
        }
        self.players[id].as_mut().unwrap().strike = next
    }
    fn shoot(&mut self, id: usize) {
        let p = self.players[id].as_mut().unwrap();
        let slot = p.guns.slot;
        let w = &R.weapons[slot as usize];
        let (cmd, body, lag) = p.shot;
        let o = eye(body.p, body.duck);
        let spread = (w.spread
            + if body.ground {
                body.speed() * 0.0026
            } else {
                0.04
            }
            + p.guns.recoil * 0.28)
            * if body.duck { 0.58 } else { 1. };
        let yaw = cmd.yaw + random(&mut self.seed) * spread;
        // Recoil at the pitch limit must not carry the shot over the vertical.
        let aim = cmd.pitch + p.guns.recoil + random(&mut self.seed) * spread;
        let d = heading(yaw, aim.min(FRAC_PI_2 - 0.001));
        p.guns.recoil = (p.guns.recoil + w.kick * if body.duck { 0.76 } else { 1. }).min(0.078);
        let map = &MAPS[self.map];
        let mut dist = map.trace(o, d).min(w.range);
        let mut victim = NONE;
        let mut head = false;
        let p = self.players[id].as_ref().unwrap();
        for (j, other) in self.players.iter().enumerate() {
            let Some(q) = other else { continue };
            // Rounds pass through teammates, as players do.
            if j == id || q.hp == 0 || q.stats.allied(&p.stats) {
                continue;
            }
            let (t, h) = target(o, d, q.pose(p.stats.ping, lag));
            if t < dist {
                dist = t;
                head = h;
                victim = j as u8
            }
        }
        let mut info = head as u8;
        if victim != NONE && self.shielded(victim as usize) {
            info = BLOCKED
        } else if victim != NONE {
            let damage = w.damage * if head { R.headshot } else { 1. };
            info |= (self.wound(id, victim as usize, damage, slot, head) as u8) << 1
        }
        self.events.push(Event {
            kind: 1,
            actor: id as u8,
            weapon: slot,
            victim,
            info,
            start: o,
            end: std::array::from_fn(|i| o[i] + d[i] * dist),
        })
    }
}
