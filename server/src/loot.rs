use crate::{game::*, world::*};

/// What an eliminated player leaves behind for whoever runs over it.
#[derive(Clone, Copy)]
pub struct Loot {
    pub id: u16,
    pub p: V,
    age: u16,
    /// Rounds for the rifle and the pistol.
    pub ammo: [u8; 2],
    /// Fragmentation and smoke grenades.
    pub nades: [u8; 2],
}
impl Game {
    /// Lays everything a player has left on the ground below.
    pub fn shed(&mut self, id: usize) {
        let p = self.players[id].as_ref().unwrap();
        let (g, [x, y, z]) = (&p.guns, p.body.p);
        let ammo = [0, 1].map(|i| g.ammo[i] + g.reserve[i]);
        let nades = [g.ammo[3], g.ammo[4]];
        if ammo == [0; 2] && nades == [0; 2] {
            return;
        }
        let depth = MAPS[self.map].trace([x, y + 0.3, z], [0., -1., 0.]) - 0.3;
        self.serial = self.serial.wrapping_add(1).max(1);
        self.loot.push(Loot {
            id: self.serial,
            p: [x, y - depth, z],
            age: 0,
            ammo,
            nades,
        })
    }
    /// Hands loot to the players on it, as much as they can carry. The rest stays until its time is up.
    pub fn collect(&mut self) {
        let map = &MAPS[self.map];
        let (players, events) = (&mut self.players, &mut self.events);
        self.loot.retain_mut(|l| {
            l.age += 1;
            for (id, p) in players.iter_mut().enumerate() {
                let Some(p) = p else { continue };
                let [x, y, z] = sub(l.p, p.body.p);
                if p.hp == 0 || x.hypot(z) > R.loot.reach || y.abs() > 1. {
                    continue;
                }
                // Not through a wall.
                let up = |[x, y, z]: V| [x, y + 0.4, z];
                if map.trace(up(p.body.p), sub(l.p, p.body.p)) < 1. {
                    continue;
                }
                let mut info = 0;
                for i in 0..2 {
                    let hand = &mut p.guns.ammo[3 + i];
                    let take = R.loot.nades.saturating_sub(*hand).min(l.nades[i]);
                    *hand += take;
                    l.nades[i] -= take;
                    info |= ((take > 0) as u8) << i;
                    let spare = &mut p.guns.reserve[i];
                    let take = R.weapons[i].reserve.saturating_sub(*spare).min(l.ammo[i]);
                    *spare += take;
                    l.ammo[i] -= take;
                    info |= ((take > 0) as u8) << (2 + i)
                }
                if info != 0 {
                    events.push(Event {
                        kind: 12,
                        actor: id as u8,
                        weapon: p.guns.slot,
                        victim: NONE,
                        info,
                        start: l.p,
                        end: l.p,
                    })
                }
            }
            l.age < R.loot.time && (l.ammo != [0; 2] || l.nades != [0; 2])
        })
    }
}
