use crate::{game::*, world::*};
use std::f32::consts::PI;
pub const UNIT: f32 = 32767. / PI;
/// Reads a join request as its side and nickname. Side 0 is the free-for-all room, 1 and 2 are teams.
pub fn hello(bytes: &[u8]) -> Option<(u8, String)> {
    if !(3..=50).contains(&bytes.len()) || bytes[0] != 1 || bytes[1] > 2 {
        return None;
    }
    let s = std::str::from_utf8(&bytes[2..]).ok()?.trim();
    if !(1..=16).contains(&s.chars().count())
        || !s
            .chars()
            .all(|c| c.is_alphanumeric() || mark(c) || " ._-".contains(c))
    {
        return None;
    }
    Some((bytes[1], s.into()))
}
/// Many scripts spell words with combining marks, which do not count as alphanumeric.
fn mark(c: char) -> bool {
    matches!(c, '\u{300}'..='\u{36f}' | '\u{591}'..='\u{5c7}' | '\u{64b}'..='\u{65f}'
        | '\u{900}'..='\u{109f}' | '\u{1780}'..='\u{17dd}')
}
pub fn input(b: &[u8]) -> Option<Input> {
    if b.len() != 12 || b[0] != 2 {
        return None;
    }
    let seq = u32::from_le_bytes(b[1..5].try_into().ok()?);
    let flags = u16::from_le_bytes([b[5], b[6]]);
    let yaw = i16::from_le_bytes([b[7], b[8]]);
    let pitch = i16::from_le_bytes([b[9], b[10]]);
    if flags > 1023 || yaw == i16::MIN || pitch.unsigned_abs() > 16200 || b[11] as usize >= SLOTS {
        return None;
    }
    Some(Input {
        seq,
        flags,
        yaw: yaw as f32 / UNIT,
        pitch: pitch as f32 / UNIT,
        weapon: b[11],
    })
}
/// Reads a vote for the next map as its index.
pub fn vote(b: &[u8]) -> Option<usize> {
    match *b {
        [4, map] if (map as usize) < MAPS_LEN => Some(map as usize),
        _ => None,
    }
}
fn coord(out: &mut Vec<u8>, p: V) {
    for a in p {
        out.extend(((a * 100.).round() as i16).to_le_bytes())
    }
}
pub fn event(e: &Event) -> Vec<u8> {
    let mut out = Vec::with_capacity(18);
    out.extend([132, e.kind, e.actor, e.weapon, e.victim, e.info]);
    coord(&mut out, e.start);
    coord(&mut out, e.end);
    out
}
#[derive(Copy, Clone, Default, PartialEq)]
struct Pose {
    life: u16,
    xyz: [i16; 3],
    aim: [i16; 2],
    flags: u8,
    hp: u8,
    slot: u8,
}
#[derive(Copy, Clone, Default)]
struct Local {
    seq: u32,
    body: Body,
    guns: Guns,
    respawn: u8,
    fall: Option<Fall>,
    vote: Option<usize>,
}
#[derive(Default)]
pub struct Frame {
    tick: u32,
    time: u16,
    results: bool,
    map: u8,
    /// The map that is ahead for the next round, and the votes for each.
    next: u8,
    votes: [u8; MAPS_LEN],
    active: u16,
    poses: [Pose; N],
    own: [Local; N],
    /// The players each recipient is told about.
    shown: [u16; N],
    /// Grenades and clouds in the air, encoded, with the seats that receive them.
    nades: Vec<(u16, Vec<u8>)>,
    /// What eliminated players left behind, encoded.
    loot: Vec<u8>,
    roster: Vec<u8>,
    pub rate: u16,
}
impl Frame {
    pub fn new(g: &Game, rate: u16) -> Self {
        let mut f = Self {
            tick: g.tick,
            time: g.remaining as u16,
            results: g.results.is_some(),
            map: g.map as u8,
            next: g.next() as u8,
            votes: g.votes(),
            rate,
            shown: g.shown(),
            ..Default::default()
        };
        for (i, p) in g.players.iter().enumerate() {
            let Some(p) = p else { continue };
            f.active |= 1 << i;
            f.poses[i] = Pose {
                life: p.life,
                xyz: p.body.p.map(|x| (x * 100.).round() as i16),
                aim: [p.input.yaw, p.input.pitch].map(|x| (x * UNIT).round() as i16),
                flags: p.body.duck as u8
                    | ((p.body.ground as u8) << 1)
                    | (p.stats.team << 2)
                    | (p.figure << 4)
                    | (((p.shield > 0) as u8) << 5),
                hp: p.hp,
                slot: p.guns.slot,
            };
            f.own[i] = Local {
                seq: p.input.seq,
                body: p.body,
                guns: p.guns,
                respawn: if p.hp == 0 {
                    p.wake.wrapping_sub(g.tick).min(128) as u8
                } else {
                    0
                },
                fall: p.fall,
                vote: p.vote,
            };
        }
        for n in &g.nades {
            let mut row = n.id.to_le_bytes().to_vec();
            row.push(if n.open { 2 } else { n.smoke as u8 });
            row.push((n.age / 4).min(255) as u8);
            coord(&mut row, n.p);
            f.nades.push((n.seen, row))
        }
        f.loot.push(g.loot.len() as u8);
        for l in &g.loot {
            f.loot.extend(l.id.to_le_bytes());
            let [frag, smoke] = l.nades;
            let [rifle, pistol] = l.ammo.map(|n| (n > 0) as u8);
            f.loot.push(frag | smoke << 2 | rifle << 4 | pistol << 5);
            coord(&mut f.loot, l.p)
        }
        let live = g.players.each_ref().map(|p| p.as_ref().map(|p| &p.stats));
        let scores = match &g.results {
            Some(r) => r.each_ref().map(Option::as_ref),
            None => live,
        };
        let mut ids: Vec<_> = (0..N).filter(|&i| scores[i].is_some()).collect();
        ids.sort_unstable_by_key(|&i| {
            let s = scores[i].unwrap();
            (std::cmp::Reverse(s.kills), s.deaths, i)
        });
        f.roster.push(ids.len() as u8);
        for v in g.score {
            f.roster.extend(v.to_le_bytes())
        }
        for i in ids {
            let p = scores[i].unwrap();
            let rank = 1 + scores.iter().flatten().filter(|s| s.beats(p)).count();
            f.roster.extend([i as u8, rank as u8, p.team]);
            for v in [p.kills, p.deaths, p.ping] {
                f.roster.extend(v.to_le_bytes())
            }
            f.roster.push(p.name.len() as u8);
            f.roster.extend(p.name.as_bytes())
        }
        f
    }
}
#[derive(Default)]
pub struct Encoder {
    last: [Pose; N],
    active: u16,
    full: u32,
    roster: Vec<u8>,
}
impl Encoder {
    pub fn encode(&mut self, f: &Frame, id: usize) -> Vec<u8> {
        let full = self.active == 0 || f.tick.wrapping_sub(self.full) >= 64;
        if full {
            self.full = f.tick
        }
        let scores = full || self.roster != f.roster;
        let shown = f.active & f.shown[id];
        // Opponents are only told apart as alive or eliminated, not by their health.
        let mut poses = f.poses;
        let team = |p: &Pose| p.flags >> 2 & 3;
        let mine = team(&poses[id]);
        for (i, p) in poses.iter_mut().enumerate() {
            if i != id && (mine == 0 || team(p) != mine) {
                p.hp = p.hp.min(1)
            }
        }
        let mut changed = 0u16;
        for i in 0..N {
            if shown & (1 << i) != 0
                && (full || self.active & (1 << i) == 0 || self.last[i] != poses[i])
            {
                changed |= 1 << i
            }
        }
        self.active = shown;
        self.last = poses;
        let me = f.own[id];
        let mut b = Vec::with_capacity(
            78 + f.nades.len() * 10
                + f.loot.len()
                + changed.count_ones() as usize * 15
                + if scores { f.roster.len() } else { 0 },
        );
        b.extend([
            131,
            (f.results as u8)
                | ((full as u8) << 1)
                | ((scores as u8) << 2)
                | ((me.guns.held as u8) << 3)
                | ((me.guns.want as u8) << 4)
                | (f.map << 5),
        ]);
        b.extend(f.tick.to_le_bytes());
        b.extend(f.time.to_le_bytes());
        b.extend(f.rate.to_le_bytes());
        b.extend(shown.to_le_bytes());
        b.extend(changed.to_le_bytes());
        b.extend(me.seq.to_le_bytes());
        for a in me.body.p.into_iter().chain(me.body.v) {
            b.extend(a.to_le_bytes())
        }
        b.extend(me.guns.ammo);
        b.extend(me.guns.reserve);
        b.extend([me.guns.delay, me.guns.reload, me.respawn, me.guns.prime]);
        b.extend(me.guns.recoil.to_le_bytes());
        if me.respawn > 0 {
            b.extend(me.fall.map_or([NONE, 0, 0], |l| {
                [l.by, l.weapon | l.figure << 6 | (l.head as u8) << 7, l.metres]
            }))
        }
        if f.results {
            b.extend([f.next, me.vote.map_or(NONE, |map| map as u8)]);
            b.extend(f.votes)
        }
        for (i, p) in poses.iter().enumerate() {
            if changed & (1 << i) == 0 {
                continue;
            }
            b.extend(p.life.to_le_bytes());
            for a in p.xyz.into_iter().chain(p.aim) {
                b.extend(a.to_le_bytes())
            }
            b.extend([p.flags, p.hp, p.slot])
        }
        let nades = || f.nades.iter().filter(|n| n.0 >> id & 1 != 0);
        b.push(nades().count() as u8);
        nades().for_each(|n| b.extend(&n.1));
        b.extend(&f.loot);
        if scores {
            self.roster.clone_from(&f.roster);
            b.extend(&f.roster)
        }
        b
    }
}
