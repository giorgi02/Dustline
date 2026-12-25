use serde::Deserialize;
use std::sync::LazyLock;
pub type V = [f32; 3];
/// Rifle, pistol, knife, fragmentation grenade and smoke grenade.
pub const SLOTS: usize = 5;
#[derive(Deserialize)]
#[allow(non_snake_case)]
pub struct Rules {
    pub hz: u32,
    pub radius: f32,
    pub height: f32,
    pub duck: f32,
    pub step: f32,
    pub jump: f32,
    pub gravity: f32,
    pub friction: f32,
    pub stop: f32,
    pub accel: f32,
    pub air: f32,
    pub airCap: f32,
    pub maxSpeed: f32,
    pub switch: u8,
    pub headshot: f32,
    /// Ticks for which a player cannot be hurt after a spawn, unless they attack.
    pub shield: u32,
    pub weapons: [Weapon; SLOTS],
    pub slash: Slash,
    pub blade: Blade,
    pub throw: Throw,
    pub heal: Heal,
    pub loot: Bounty,
}
/// Health returns after `wait` ticks without a wound, one point in every `every` ticks.
#[derive(Deserialize)]
pub struct Heal {
    pub wait: u32,
    pub every: u32,
}
/// How long the belongings of the eliminated last, how close they are picked up from and how many
/// grenades of a kind a player can carry.
#[derive(Deserialize)]
pub struct Bounty {
    pub time: u16,
    pub reach: f32,
    pub nades: u8,
}
/// Both grenades fly alike. For the smoke, the weapon's range is the radius of its cloud.
#[derive(Deserialize)]
pub struct Throw {
    /// Ticks from the release of the button until the grenade leaves the hand.
    pub wind: u8,
    pub far: f32,
    pub near: f32,
    /// Radians the throw goes above the aim.
    pub lift: f32,
    pub gravity: f32,
    /// Share of the speed kept by a bounce.
    pub bounce: f32,
    pub size: f32,
    pub fuse: u16,
    /// Ticks a cloud lasts.
    pub cloud: u16,
}
/// The solid part of a knife attack, which stays out for `ticks`.
#[derive(Deserialize)]
pub struct Blade {
    /// How far it reaches to each side of its line.
    pub width: f32,
    /// How far the arm behind it hangs below the eyes.
    pub drop: f32,
    /// Ticks until a stab is fully extended.
    pub rise: u8,
    pub ticks: u8,
}
/// The knife's second attack. It sweeps `arc` radians to each side of the aim.
#[derive(Deserialize)]
pub struct Slash {
    pub damage: f32,
    pub interval: u8,
    pub range: f32,
    pub arc: f32,
}
#[derive(Deserialize)]
pub struct Weapon {
    pub speed: f32,
    pub interval: u8,
    pub damage: f32,
    pub mag: u8,
    pub reserve: u8,
    pub reload: u8,
    pub kick: f32,
    pub spread: f32,
    pub range: f32,
}
#[derive(Deserialize)]
pub struct Map {
    pub name: String,
    boxes: Vec<(String, f32, f32, f32, f32, f32, f32)>,
    spawns: Vec<V>,
}
pub static R: LazyLock<Rules> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../shared/rules.json")).unwrap());
pub const MAPS_LEN: usize = 2;
/// Rounds rotate through these in order, unless the players vote for another.
pub static MAPS: LazyLock<[Map; MAPS_LEN]> = LazyLock::new(|| {
    [
        include_str!("../../shared/sirocco.json"),
        include_str!("../../shared/khamsin.json"),
    ]
    .map(|json| serde_json::from_str(json).unwrap())
});
pub const FIRE: u16 = 128;
pub const RELOAD: u16 = 256;
pub const SLASH: u16 = 512;
#[derive(Clone, Copy, Default, Debug)]
pub struct Input {
    pub seq: u32,
    pub flags: u16,
    pub yaw: f32,
    pub pitch: f32,
    pub weapon: u8,
}
#[derive(Default, Clone, Copy, Debug)]
pub struct Body {
    pub p: V,
    pub v: V,
    pub duck: bool,
    pub ground: bool,
}
pub fn heading(yaw: f32, pitch: f32) -> V {
    let (s, c) = yaw.sin_cos();
    let (v, u) = pitch.sin_cos();
    [-s * u, v, -c * u]
}
pub fn height(duck: bool) -> f32 {
    if duck { R.duck } else { R.height }
}
pub fn eye(p: V, duck: bool) -> V {
    [p[0], p[1] + height(duck) - 0.19, p[2]]
}
pub fn length([x, y, z]: V) -> f32 {
    (x * x + y * y + z * z).sqrt()
}
pub fn sub(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
pub fn ray(o: V, d: V, min: V, max: V) -> f32 {
    let (mut lo, mut hi) = (0f32, f32::INFINITY);
    for i in 0..3 {
        if d[i].abs() < 0.000001 {
            if o[i] < min[i] || o[i] > max[i] {
                return f32::INFINITY;
            }
            continue;
        }
        let a = (min[i] - o[i]) / d[i];
        let b = (max[i] - o[i]) / d[i];
        lo = lo.max(a.min(b));
        hi = hi.min(a.max(b));
        if lo > hi {
            return f32::INFINITY;
        }
    }
    lo
}
impl Map {
    pub fn spawns(&self) -> &[V] {
        &self.spawns
    }
    pub fn trace(&self, o: V, d: V) -> f32 {
        let mut t = if d[1] < 0. {
            -o[1] / d[1]
        } else {
            f32::INFINITY
        };
        for &(_, x, y, z, a, b, c) in &self.boxes {
            t = t.min(ray(o, d, [x, y, z], [a, b, c]))
        }
        t
    }
    /// Whether a box stands between two points. `last` is the box that did so before, which often does again.
    pub fn blocked(&self, a: V, b: V, last: &mut usize) -> bool {
        let d = sub(b, a);
        let hit = |i: usize| {
            let (_, x, y, z, u, v, w) = self.boxes[i];
            ray(a, d, [x, y, z], [u, v, w]) < 1.
        };
        if hit(*last) {
            return true;
        }
        let found = (0..self.boxes.len()).find(|&i| hit(i));
        *last = found.unwrap_or(*last);
        found.is_some()
    }
    /// Whether a small object of radius `r` would touch the ground or a box.
    pub fn solid(&self, [x, y, z]: V, r: f32) -> bool {
        y < r
            || self.boxes.iter().any(|&(_, a, b, c, u, v, w)| {
                x + r > a && x - r < u && y + r > b && y - r < v && z + r > c && z - r < w
            })
    }
    pub fn clear(&self, [x, y, z]: V, h: f32) -> bool {
        let r = R.radius;
        !self.boxes.iter().any(|&(_, a, b, c, u, v, w)| {
            x + r > a && x - r < u && z + r > c && z - r < w && y + h > b && y < v
        })
    }
}
impl Body {
    pub fn speed(&self) -> f32 {
        self.v[0].hypot(self.v[2])
    }
    pub fn step(&mut self, i: Input, weapon: usize, map: &Map) {
        let dt = 1. / R.hz as f32;
        let key = |bit: u16| if i.flags & bit != 0 { 1f32 } else { 0. };
        self.duck = key(32) > 0. || !map.clear(self.p, R.height);
        let h = height(self.duck);
        let (s, c) = i.yaw.sin_cos();
        let f = key(1) - key(2);
        let r = key(8) - key(4);
        let mag = f.hypot(r).max(1.);
        let dir = [(r * c - f * s) / mag, 0., (-f * c - r * s) / mag];
        let speed = R.weapons[weapon].speed
            * if self.duck {
                0.38
            } else if key(64) > 0. {
                0.52
            } else {
                1.
            };
        if self.ground && key(16) > 0. {
            self.v[1] = R.jump;
            self.ground = false
        }
        let old = self.speed();
        if self.ground && old > 0. {
            let scale = (1. - old.max(R.stop) * R.friction * dt / old).max(0.);
            self.v[0] *= scale;
            self.v[2] *= scale;
        }
        let (cap, rate) = if self.ground {
            (speed, R.accel)
        } else {
            (R.airCap, R.air)
        };
        let add = (cap - self.v[0] * dir[0] - self.v[2] * dir[2]).clamp(0., rate * speed * dt);
        for a in [0, 2] {
            self.v[a] += dir[a] * add
        }
        let scale = (R.maxSpeed / self.speed()).min(1.);
        for a in [0, 2] {
            self.v[a] *= scale;
            let mut next = self.p;
            next[a] += self.v[a] * dt;
            if !map.clear(next, h) {
                let mut up = next;
                up[1] += R.step;
                let mut top = self.p;
                top[1] = up[1];
                if self.ground && map.clear(up, h) && map.clear(top, h) {
                    next = up
                } else {
                    self.v[a] = 0.;
                    continue;
                }
            }
            self.p = next;
        }
        self.v[1] -= R.gravity * dt;
        let [x, y, z] = self.p;
        let mut ny = y + self.v[1] * dt;
        if self.ground {
            ny -= R.step
        }
        self.ground = false;
        let r = R.radius;
        let mut floor = 0f32;
        for &(_, a, b, c, u, v, w) in &map.boxes {
            if x + r <= a || x - r >= u || z + r <= c || z - r >= w {
                continue;
            }
            if v <= y {
                floor = floor.max(v)
            }
            if b >= y + h && ny + h > b {
                ny = b - h;
                self.v[1] = 0.
            }
        }
        if ny <= floor {
            ny = floor;
            self.ground = true;
            self.v[1] = 0.
        }
        // Snap to nearby supports, never accelerate off a ledge.
        else if self.v[1] < 0. {
            ny = y + self.v[1] * dt
        }
        self.p[1] = ny;
    }
}
