use crate::world::*;

/// A thrown grenade, or the cloud a smoke grenade has opened into.
#[derive(Clone, Copy)]
pub struct Nade {
    pub id: u16,
    /// The seat that threw it. Its grenades leave the match along with the player.
    pub owner: usize,
    pub smoke: bool,
    pub open: bool,
    /// Ticks since the throw, or since the cloud opened.
    pub age: u16,
    pub p: V,
    /// Seats that have had it in sight.
    pub seen: u16,
    v: V,
}
/// What a grenade did in a tick.
#[derive(Debug, PartialEq)]
pub enum Act {
    Fly,
    Bounce,
    Burst,
    Open,
    Gone,
}
impl Nade {
    /// Throws from `p` along the aim, a little above it, on top of the thrower's own speed.
    pub fn throw(id: u16, owner: usize, smoke: bool, p: V, aim: &Input, lob: bool, own: V) -> Self {
        let t = &R.throw;
        let speed = if lob { t.near } else { t.far };
        let d = heading(aim.yaw, (aim.pitch + t.lift).min(1.55));
        Self {
            id,
            owner,
            smoke,
            open: false,
            age: 0,
            p,
            seen: 0,
            v: std::array::from_fn(|i| d[i] * speed + own[i] * 0.6),
        }
    }
    pub fn step(&mut self, map: &Map) -> Act {
        let t = &R.throw;
        self.age += 1;
        if self.open {
            return if self.age < t.cloud { Act::Fly } else { Act::Gone };
        }
        let impact = self.fly(map);
        if !self.smoke && self.age >= t.fuse {
            return Act::Burst;
        }
        // Smoke opens where it comes to rest, or wherever it is after twice the fuse.
        if self.smoke && self.age >= 32 && (length(self.v) < 0.3 || self.age >= t.fuse * 2) {
            self.open = true;
            self.age = 0;
            return Act::Open;
        }
        if impact > 1.5 { Act::Bounce } else { Act::Fly }
    }
    /// Moves by one tick and returns the speed of the hardest impact.
    fn fly(&mut self, map: &Map) -> f32 {
        let t = &R.throw;
        let dt = 1. / R.hz as f32;
        self.v[1] -= t.gravity * dt;
        // Steps shorter than the grenade, so that it cannot skip a thin wall.
        let parts = (length(self.v) * dt / t.size).ceil().max(1.);
        let mut hardest = 0f32;
        for _ in 0..parts as u32 {
            for a in 0..3 {
                let mut next = self.p;
                next[a] += self.v[a] * dt / parts;
                if !map.solid(next, t.size) {
                    self.p = next;
                    continue;
                }
                let impact = self.v[a].abs();
                hardest = hardest.max(impact);
                self.v[a] *= -t.bounce;
                if impact < 1. {
                    self.v[a] = 0.
                }
                // Surfaces scrub speed off, a hard knock more than rolling.
                for b in (0..3).filter(|&b| b != a) {
                    self.v[b] *= if impact > 1. { 0.8 } else { 0.94 }
                }
            }
        }
        hardest
    }
}
