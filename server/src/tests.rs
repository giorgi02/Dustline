use crate::{game::*, nade::*, protocol::*, world::*};
fn setup() -> Game {
    seats([0, 0])
}
fn seats<const K: usize>(teams: [u8; K]) -> Game {
    let mut g = Game::default();
    for (i, team) in teams.into_iter().enumerate() {
        assert_eq!(g.join(format!("P{i}"), team), Ok(i))
    }
    g
}
fn cmd(seq: u32, flags: u16, weapon: u8) -> Input {
    Input {
        seq,
        flags,
        weapon,
        ..Default::default()
    }
}
fn place(g: &mut Game, id: usize, p: V) {
    // A new life has a fresh rewind history.
    let mut player = Player::default();
    player.hp = 100;
    let prev = g.players[id].take().unwrap();
    player.body = Body {
        p,
        ground: true,
        ..Default::default()
    };
    player.guns = prev.guns;
    player.stats = prev.stats;
    g.players[id] = Some(player)
}
fn drive(g: &mut Game, flags: u16, weapon: u8, n: u32) {
    for _ in 0..n {
        let p = g.players[0].as_mut().unwrap();
        assert!(p.enqueue(cmd(p.last + 1, flags, weapon)));
        g.step()
    }
}
fn me(g: &Game) -> &Player {
    g.players[0].as_ref().unwrap()
}
fn them(g: &Game) -> &Player {
    g.players[1].as_ref().unwrap()
}
#[test]
fn input_format_and_rejection() {
    let mut b = [2, 4, 3, 2, 1, 129, 1, 1, 0, 255, 255, 2];
    let i = input(&b).unwrap();
    assert_eq!(i.seq, 0x01020304);
    assert_eq!(i.flags, 385);
    assert_eq!(i.weapon, 2);
    assert_eq!(i.pitch, -1. / UNIT);
    for n in 0..12 {
        assert!(input(&b[..n]).is_none())
    }
    b[11] = SLOTS as u8;
    assert!(input(&b).is_none());
    b[11] = 1;
    b[10] = 100;
    assert!(input(&b).is_none());
    b[10] = 0;
    b[6] = 3;
    assert_eq!(input(&b).unwrap().flags, 129 | RELOAD | SLASH);
    b[6] = 4;
    assert!(input(&b).is_none());
    for raw in [
        b"".as_slice(),
        b"\x01\x00",
        b"\x01\x00  ",
        b"\x01\x00<>",
        b"\x01\x00\xff",
        b"\x01\x03F",
        b"\x02\x00F",
        b"\x01\x0012345678901234567",
    ] {
        assert!(hello(raw).is_none())
    }
    assert_eq!(hello(b"\x01\x02 Vega ").unwrap(), (2, "Vega".into()));
}
#[test]
fn state_delta_recovery_and_event() {
    let mut g = setup();
    place(&mut g, 0, [2., 0., 5.]);
    place(&mut g, 1, [2., 0., 1.]);
    g.look();
    let mut enc = Encoder::default();
    let f = Frame::new(&g, 6400);
    let b = enc.encode(&f, 0);
    assert_eq!(&b[..2], &[131, 6]);
    assert_eq!(&b[6..14], &[0, 75, 0, 25, 3, 0, 3, 0]);
    assert_eq!(&b[90..93], &[0, 0, 2]);
    assert_eq!(enc.encode(&f, 0).len(), 62);
    drive(&mut g, 1, 0, 64);
    assert_eq!(enc.encode(&Frame::new(&g, 6400), 0)[1], 6);
    let e = Event {
        kind: 1,
        actor: 2,
        weapon: 1,
        victim: 4,
        info: 3,
        start: [1., 2., -1.],
        end: [0.; 3],
    };
    assert_eq!(
        event(&e),
        [
            132, 1, 2, 1, 4, 3, 100, 0, 200, 0, 156, 255, 0, 0, 0, 0, 0, 0
        ]
    );
}
#[test]
fn seats_and_spawns() {
    let mut g = setup();
    for i in 2..N {
        assert_eq!(g.join("Test".into(), 0), Ok(i))
    }
    for (index, map) in MAPS.iter().enumerate() {
        assert!(map.spawns().len() >= N);
        assert!(map.spawns().iter().all(|&s| map.clear(s, R.height)));
        g.map = index;
        for id in 0..N {
            place(&mut g, id, [0., 20., 0.]);
            g.players[id].as_mut().unwrap().hp = 0
        }
        for id in 0..N {
            g.players[id].as_mut().unwrap().wake = g.tick + 1
        }
        g.step();
        for (i, p) in g.players.iter().flatten().enumerate() {
            assert_eq!(p.hp, 100);
            assert!(map.clear(p.body.p, R.height));
            assert!(map.spawns().contains(&p.body.p));
            for q in g.players.iter().flatten().skip(i + 1) {
                assert!(length(sub(q.body.p, p.body.p)) >= 1.3)
            }
        }
    }
    assert_eq!(g.join("Full".into(), 0), Err(2));
    g.leave(2);
    assert_eq!(g.count(), 15);
    assert_eq!(g.join("Again".into(), 0), Ok(2));
}
#[test]
fn figures_are_drawn_for_every_life() {
    // Bit 4 of the pose flags, after the header, life, position and aim.
    let sent = |g: &Game| Encoder::default().encode(&Frame::new(g, 6400), 0)[60 + 12] >> 4 & 1;
    let first: Vec<_> = (1..=64)
        .map(|seed| {
            let mut g = Game::default();
            g.seed = 0x9e3779b1u32.wrapping_mul(seed) | 1;
            g.join("First".into(), 0).unwrap();
            assert_eq!(sent(&g), me(&g).figure);
            me(&g).figure
        })
        .collect();
    let mut g = setup();
    let lives: Vec<_> = (0..200)
        .map(|_| {
            let wake = g.tick + 1;
            let p = g.players[0].as_mut().unwrap();
            p.hp = 0;
            p.wake = wake;
            g.step();
            assert_eq!(me(&g).hp, 100);
            assert_eq!(sent(&g), me(&g).figure);
            me(&g).figure
        })
        .collect();
    for draws in [first, lives] {
        let nomads = draws.iter().filter(|&&f| f == 1).count();
        assert!(draws.iter().all(|&f| f < 2));
        assert!((draws.len() / 3..=draws.len() * 2 / 3).contains(&nomads));
    }
}
#[test]
fn bounds_movement_stairs_and_air() {
    let mut b = Body {
        p: [8., 0., -17.],
        ground: true,
        ..Default::default()
    };
    for _ in 0..60 {
        b.step(cmd(1, 2, 0), 0, &MAPS[0])
    }
    assert_eq!(b.p[1], 2.);
    assert!(b.ground);
    b.step(cmd(2, 18, 0), 0, &MAPS[0]);
    assert!(!b.ground && b.v[1] > 0.);
    let forward = b.v[2];
    b.step(cmd(3, 8, 0), 0, &MAPS[0]);
    assert!(b.v[0] > 0. && b.v[2] >= forward);
    b.p = [-21., 0., -19.];
    b.v = [0.; 3];
    b.ground = true;
    for _ in 0..15 {
        b.step(cmd(4, 5, 0), 0, &MAPS[0])
    }
    assert!((b.speed() - R.weapons[0].speed).abs() < 0.001);
    for _ in 0..600 {
        b.step(cmd(5, 5, 0), 0, &MAPS[0])
    }
    assert!(b.p[0] >= -24. + R.radius && b.p[2] >= -22. + R.radius && b.p[1] == 0.);
    b.step(cmd(6, 32, 0), 0, &MAPS[0]);
    assert!(b.duck);
    b.step(cmd(7, 0, 0), 0, &MAPS[0]);
    assert!(!b.duck)
}
#[test]
fn headroom_and_exit() {
    let mut b = Body {
        p: [-22., 0., -5.5],
        ground: true,
        ..Default::default()
    };
    b.step(cmd(1, 0, 0), 0, &MAPS[0]);
    assert!(b.duck);
    for _ in 0..60 {
        b.step(cmd(2, 1, 0), 0, &MAPS[0])
    }
    assert!(!b.duck && b.p[2] < -6.4);
}
#[test]
fn queue_bounded_and_authority() {
    let mut g = setup();
    let p = g.players[0].as_mut().unwrap();
    for n in 1..80 {
        assert!(p.enqueue(cmd(n, 129, 0)))
    }
    assert!(!p.enqueue(cmd(79, 0, 0)));
    assert!(!p.enqueue(cmd(8000, 0, 0)));
    assert_eq!(p.queue.len(), 6);
    let pos = p.body.p;
    g.step();
    assert!(length(sub(pos, me(&g).body.p)) < 0.1);
    assert_eq!(me(&g).guns.ammo[0], 29);
}
#[test]
fn rifle_reload_and_semiauto() {
    let mut g = setup();
    drive(&mut g, FIRE, 0, 6);
    assert_eq!(me(&g).guns.ammo[0], 29);
    drive(&mut g, FIRE, 0, 1);
    assert_eq!(me(&g).guns.ammo[0], 28);
    drive(&mut g, 0, 0, 6);
    drive(&mut g, RELOAD, 0, 1);
    assert_eq!(me(&g).guns.reload, 132);
    drive(&mut g, FIRE, 0, 131);
    assert_eq!(me(&g).guns.ammo[0], 28);
    drive(&mut g, 0, 0, 1);
    assert_eq!(me(&g).guns.ammo[0], 30);
    assert_eq!(me(&g).guns.reserve[0], 118);
    drive(&mut g, 0, 1, 1);
    assert_eq!(me(&g).guns.delay, R.switch);
    drive(&mut g, 0, 1, 19);
    drive(&mut g, FIRE, 1, 32);
    assert_eq!(me(&g).guns.ammo[1], 11);
    drive(&mut g, 0, 1, 1);
    drive(&mut g, FIRE, 1, 1);
    assert_eq!(me(&g).guns.ammo[1], 10);
}
#[test]
fn headshot_respawn_and_reset() {
    let mut g = setup();
    place(&mut g, 0, [2., 0., 5.]);
    place(&mut g, 1, [2., 0., 1.]);
    drive(&mut g, FIRE, 0, 1);
    assert_eq!(g.events[0].info, 3);
    assert_eq!(them(&g).hp, 0);
    assert_eq!(them(&g).stats.deaths, 1);
    assert_eq!(me(&g).stats.kills, 1);
    g.players[1].as_mut().unwrap().enqueue(cmd(1, 129, 0));
    drive(&mut g, 0, 0, 127);
    assert_eq!(them(&g).hp, 0);
    assert_eq!(them(&g).body.p, [2., 0., 1.]);
    drive(&mut g, 0, 0, 1);
    assert_eq!(them(&g).hp, 100);
    assert_eq!(them(&g).guns.ammo, [30, 12, 0, 1, 1]);
}
#[test]
fn body_occlusion_and_melee_range() {
    let mut g = setup();
    place(&mut g, 0, [2., 0., 5.]);
    place(&mut g, 1, [2., 0., 1.]);
    g.players[0].as_mut().unwrap().enqueue(Input {
        pitch: -0.14,
        ..cmd(1, FIRE, 0)
    });
    g.step();
    assert_eq!(them(&g).hp, 71);
    place(&mut g, 0, [0., 0., 4.]);
    place(&mut g, 1, [0., 0., -4.]);
    drive(&mut g, 0, 0, 16);
    drive(&mut g, FIRE, 0, 1);
    assert_eq!(them(&g).hp, 100);
    drive(&mut g, 0, 2, 32);
    drive(&mut g, FIRE, 2, 1);
    assert_eq!(them(&g).hp, 100);
    place(&mut g, 0, [2., 0., 5.]);
    place(&mut g, 1, [2., 0., 2.4]);
    drive(&mut g, 0, 2, 27);
    drive(&mut g, FIRE, 2, 1);
    assert_eq!(them(&g).hp, 100);
    place(&mut g, 1, [2., 0., 3.3]);
    drive(&mut g, 0, 2, 27);
    drive(&mut g, FIRE, 2, 1);
    assert_eq!(them(&g).hp, 45);
}
/// Clicks once with the knife and returns its contacts, each with the ticks since the click.
fn cut(g: &mut Game, flags: u16) -> Vec<(u32, Event)> {
    let mut contacts = vec![];
    for t in 0..R.blade.ticks as u32 {
        drive(g, if t == 0 { flags } else { 0 }, 2, 1);
        contacts.extend(g.events.iter().filter(|e| e.kind == 7).map(|e| (t, *e)))
    }
    contacts
}
/// Puts a knife in the first player's hand, ready to strike, and an opponent somewhere.
fn face(g: &mut Game, p: V) {
    place(g, 0, [2., 0., 5.]);
    place(g, 1, p);
    drive(g, 0, 2, 40);
}
#[test]
fn knife_stabs_with_one_button_and_slashes_with_the_other() {
    let mut g = setup();
    // A target beside the aim is out of the stab's line but inside the sweep of the slash.
    let beside = [2.62, 0., 3.7];
    face(&mut g, beside);
    drive(&mut g, FIRE, 2, 1);
    assert_eq!((g.events[0].kind, g.events[0].info), (1, 0));
    assert_eq!(me(&g).guns.delay, R.weapons[2].interval);
    face(&mut g, beside);
    assert!(cut(&mut g, FIRE).is_empty());
    face(&mut g, beside);
    drive(&mut g, SLASH, 2, 1);
    assert_eq!((g.events[0].kind, g.events[0].info), (1, 4));
    assert_eq!(me(&g).guns.delay, R.slash.interval);
    // Held, it repeats when its own cooldown ends.
    drive(&mut g, SLASH, 2, R.slash.interval as u32 - 1);
    assert_eq!(them(&g).hp, 55);
    drive(&mut g, SLASH, 2, R.blade.ticks as u32);
    assert_eq!(them(&g).hp, 10);
    // The stab reaches further, and wins when both buttons are down.
    let far = [2., 0., 2.7];
    face(&mut g, far);
    assert!(cut(&mut g, SLASH).is_empty());
    let hits = cut(&mut { face(&mut g, far); g }, FIRE | SLASH);
    assert_eq!((hits.len(), hits[0].1.victim, hits[0].1.info), (1, 1, 0));
    // Neither reaches behind the player, even with the bodies inside each other.
    let mut g = setup();
    for behind in [[2., 0., 6.2], [2., 0., 5.1]] {
        for flags in [FIRE, SLASH] {
            face(&mut g, behind);
            assert!(cut(&mut g, flags).is_empty())
        }
    }
    // The guns ignore the second button.
    drive(&mut g, 0, 0, 60);
    drive(&mut g, SLASH, 0, 10);
    assert_eq!(me(&g).guns.ammo[0], 30);
}
#[test]
fn any_two_knife_hits_kill_unless_both_are_slashes() {
    for (attacks, hp) in [
        ([FIRE, FIRE], 0),
        ([FIRE, SLASH], 0),
        ([SLASH, FIRE], 0),
        ([SLASH, SLASH], 10),
    ] {
        let mut g = setup();
        face(&mut g, [2., 0., 3.8]);
        let first = cut(&mut g, attacks[0]);
        drive(&mut g, 0, 2, 30);
        let second = cut(&mut g, attacks[1]);
        assert_eq!((first.len(), second.len(), them(&g).hp), (1, 1, hp));
        // The knife has no headshots, so bit 0 stays clear. Bit 1 marks the kill.
        assert_eq!(first[0].1.info & 3, 0);
        assert_eq!(second[0].1.info & 3, if hp == 0 { 2 } else { 0 });
        assert_eq!(me(&g).stats.kills, (hp == 0) as u16);
    }
}
#[test]
fn blade_travels_and_meets_bodies_that_cross_it() {
    // A stab needs time to reach a distant body and a slash to come round to it.
    for (z, tick) in [(4.3, 0), (3.4, 2), (2.6, 3)] {
        let mut g = setup();
        face(&mut g, [2., 0., z]);
        assert_eq!(cut(&mut g, FIRE)[0].0, tick, "{z}")
    }
    let mut g = setup();
    for (x, early) in [(2.5, true), (1.5, false)] {
        face(&mut g, [x, 0., 3.6]);
        assert_eq!(cut(&mut g, SLASH)[0].0 < 3, early)
    }
    // The opponent is out of line at the click and runs into the blade while it is out.
    face(&mut g, [2.9, 0., 3.4]);
    let mut hit = false;
    for t in 0..R.blade.ticks {
        g.players[1].as_mut().unwrap().body.p[0] -= 0.12;
        drive(&mut g, if t == 0 { FIRE } else { 0 }, 2, 1);
        hit |= g.events.iter().any(|e| e.kind == 7 && e.victim == 1);
        assert!(t > 3 || !hit)
    }
    assert!(hit);
    // It also meets a crouched body under a level aim, and one hit is all an attack does.
    for flags in [FIRE, SLASH] {
        face(&mut g, [2., 0., 3.7]);
        let mut contacts = 0;
        for t in 0..R.blade.ticks {
            let p = g.players[1].as_mut().unwrap();
            assert!(p.enqueue(cmd(p.last + 1, 32, 0)));
            drive(&mut g, if t == 0 { 0 } else { flags }, 2, 1);
            assert!(them(&g).body.duck);
            contacts += g.events.iter().filter(|e| e.kind == 7).count()
        }
        assert_eq!(contacts, 1);
    }
}
#[test]
fn walls_stop_the_blade_and_ring_once() {
    // Somewhere to face a wall too wide to reach around.
    let map = &MAPS[0];
    let towards = |p: V, a: f32| map.trace(eye(p, false), [a.sin(), 0., -a.cos()]) * a.cos();
    let ahead = |p: V| towards(p, 0.);
    let spot = (0..40)
        .flat_map(|x| (0..40).map(move |z| [x as f32 - 20., 0., z as f32 - 20.]))
        .find(|&p| {
            map.clear(p, R.height)
                && (0.6..1.2).contains(&ahead(p))
                && (-9..=9).all(|a| (towards(p, a as f32 * 0.1) - ahead(p)).abs() < 0.001)
        })
        .unwrap();
    for flags in [FIRE, SLASH] {
        let mut g = setup();
        place(&mut g, 0, spot);
        // Behind the face of the wall, within reach if nothing were in between.
        place(&mut g, 1, [spot[0], 0., spot[2] - ahead(spot) - 0.5]);
        drive(&mut g, 0, 2, 20);
        let contacts = cut(&mut g, flags);
        assert_eq!((contacts.len(), contacts[0].1.victim), (1, NONE));
        assert_eq!(them(&g).hp, 100);
    }
}
#[test]
fn an_eliminated_player_drops_the_attack() {
    let mut g = setup();
    face(&mut g, [2., 0., 2.7]);
    drive(&mut g, FIRE, 2, 1);
    let p = g.players[0].as_mut().unwrap();
    p.hp = 0;
    p.wake = g.tick + 100;
    for _ in 0..20 {
        g.step()
    }
    assert_eq!(them(&g).hp, 100);
}
#[test]
fn rewind_uses_full_rtt_and_bounded_history() {
    // The target sidesteps `age` ticks before the shot. Four interpolation ticks plus
    // the whole round trip reach back to the old pose, and no further.
    for (age, ping, hit) in [
        (4, 0, true),
        (5, 0, false),
        (8, 62, true),
        (9, 62, false),
        (10, 100, true),
        (10, 999, true),
        (11, 999, false),
    ] {
        let mut g = setup();
        place(&mut g, 0, [2., 0., 5.]);
        place(&mut g, 1, [2., 0., 1.]);
        g.players[0].as_mut().unwrap().stats.ping = ping;
        for _ in 0..12 {
            g.step()
        }
        g.players[1].as_mut().unwrap().body.p[0] = 3.;
        for _ in 1..age {
            g.step()
        }
        drive(&mut g, FIRE, 0, 1);
        assert_eq!(them(&g).hp == 0, hit);
    }
}
#[test]
fn rewind_counts_queue_wait() {
    let mut g = setup();
    place(&mut g, 0, [2., 0., 5.]);
    place(&mut g, 1, [2., 0., 1.]);
    drive(&mut g, 0, 0, 12);
    g.players[1].as_mut().unwrap().body.p[0] = 3.;
    drive(&mut g, 0, 0, 3);
    // The shot runs five ticks after the sidestep, one of them spent in the queue.
    let p = g.players[0].as_mut().unwrap();
    assert!(p.enqueue(cmd(p.last + 1, 0, 0)));
    assert!(p.enqueue(cmd(p.last + 1, FIRE, 0)));
    g.step();
    g.step();
    assert_eq!(me(&g).guns.ammo[0], 29);
    assert_eq!(them(&g).hp, 0);
}
#[test]
fn late_burst_catches_up_and_backlog_drains() {
    let mut on_time = setup();
    let mut late = setup();
    drive(&mut on_time, 1, 0, 14);
    drive(&mut late, 1, 0, 8);
    // Three commands arrive late and together. The grounded body waited for them.
    for _ in 0..3 {
        late.step()
    }
    let p = late.players[0].as_mut().unwrap();
    for _ in 0..3 {
        assert!(p.enqueue(cmd(p.last + 1, 1, 0)))
    }
    drive(&mut late, 1, 0, 3);
    assert_eq!(me(&late).queue.len(), 0);
    assert_eq!(me(&late).body.p, me(&on_time).body.p);
    assert_eq!(me(&late).body.v, me(&on_time).body.v);
    // After a long gap the server has already simulated most of the missing ticks.
    for _ in 0..10 {
        late.step()
    }
    let p = late.players[0].as_mut().unwrap();
    for _ in 0..6 {
        assert!(p.enqueue(cmd(p.last + 1, 1, 0)))
    }
    drive(&mut late, 1, 0, 3);
    assert_eq!(me(&late).queue.len(), 2);
    // The surplus is retired within the window and a tap inside it still counts.
    for n in 0..20 {
        drive(&mut late, if n == 11 { 1 | FIRE } else { 1 }, 0, 1)
    }
    assert_eq!(me(&late).queue.len(), 0);
    assert_eq!(me(&late).input.seq, me(&late).last);
    assert_eq!(me(&late).guns.ammo[0], 29);
    drive(&mut late, 1, 0, 40);
    assert_eq!(me(&late).queue.len(), 0);
}
#[test]
fn jittery_backlog_is_retired() {
    let mut g = setup();
    drive(&mut g, 1, 0, 8);
    // One surplus command, then uneven delivery that empties the queue every fifth tick.
    let p = g.players[0].as_mut().unwrap();
    assert!(p.enqueue(cmd(p.last + 1, 1, 0)));
    let mut empty = 0;
    for tick in 0..100 {
        let p = g.players[0].as_mut().unwrap();
        for _ in 0..[1, 1, 1, 0, 2][tick % 5] {
            assert!(p.enqueue(cmd(p.last + 1, 1, 0)))
        }
        g.step();
        if tick < 5 {
            assert_eq!(me(&g).queue.len(), [1, 1, 1, 0, 1][tick])
        }
        if tick >= 75 && me(&g).queue.is_empty() {
            empty += 1
        }
    }
    assert_eq!(empty, 25);
}
#[test]
fn pistol_click_waits_for_cooldown() {
    let mut g = setup();
    drive(&mut g, 0, 1, 20);
    // Five short clicks ten ticks apart, quicker than the 12-tick interval.
    for _ in 0..5 {
        drive(&mut g, FIRE, 1, 4);
        drive(&mut g, 0, 1, 6)
    }
    assert_eq!(me(&g).guns.ammo[1], 7);
    // A held trigger never repeats and a click during a reload is not kept.
    drive(&mut g, FIRE, 1, 40);
    assert_eq!(me(&g).guns.ammo[1], 6);
    drive(&mut g, RELOAD, 1, 1);
    drive(&mut g, FIRE, 1, 4);
    drive(&mut g, 0, 1, 120);
    assert_eq!(me(&g).guns.ammo[1], 12);
}
#[test]
fn walking_is_silent_with_every_weapon() {
    for weapon in 0..3 {
        let mut g = setup();
        place(&mut g, 0, [-4., 0., 19.]);
        let mut steps = |flags, n| {
            let mut count = 0;
            for _ in 0..n {
                drive(&mut g, flags, weapon, 1);
                count += g.events.iter().filter(|e| e.kind == 4).count()
            }
            count
        };
        assert_eq!(steps(1 | 64, 64), 0);
        assert!(steps(1, 40) > 0);
    }
}
#[test]
fn eliminated_body_falls_and_recoil_stays_below_vertical() {
    let mut g = setup();
    place(&mut g, 0, [2., 0., 5.]);
    place(&mut g, 1, [2., 1., 1.]);
    let q = g.players[1].as_mut().unwrap();
    q.body.ground = false;
    q.hp = 1;
    drive(&mut g, FIRE, 0, 1);
    assert_eq!(them(&g).hp, 0);
    assert!(them(&g).body.p[1] > 0.9);
    drive(&mut g, 0, 0, 40);
    assert_eq!(them(&g).hp, 0);
    assert_eq!(them(&g).body.p, [2., 0., 1.]);
    // Looking straight up, every round of a long burst still leaves forwards.
    place(&mut g, 0, [0., 0., 11.]);
    let mut shots = 0;
    for _ in 0..60 {
        let p = g.players[0].as_mut().unwrap();
        p.enqueue(Input {
            pitch: 16200. / UNIT,
            ..cmd(p.last + 1, FIRE, 0)
        });
        g.step();
        for e in g.events.iter().filter(|e| e.kind == 1) {
            shots += 1;
            assert!(e.end[1] > e.start[1] + 80. && e.end[2] < e.start[2]);
        }
    }
    assert_eq!(shots, 10);
}
#[test]
fn timer_results_ties_and_restart() {
    let mut g = setup();
    let a = Stats {
        kills: 3,
        deaths: 2,
        ..Default::default()
    };
    let b = Stats {
        kills: 3,
        deaths: 4,
        ..Default::default()
    };
    assert!(a.beats(&b) && !b.beats(&a) && !a.beats(&a));
    g.players[0].as_mut().unwrap().stats = b;
    g.players[1].as_mut().unwrap().stats = a;
    for _ in 1..19200 {
        g.step()
    }
    assert!(g.results.is_none());
    assert_eq!(g.remaining, 1);
    g.step();
    let frame = Encoder::default().encode(&Frame::new(&g, 6400), 0);
    // The roster of two ends the packet.
    assert_eq!(&frame[frame.len() - 25..][..8], &[2, 0, 0, 0, 0, 1, 1, 0]);
    assert_eq!(g.remaining, 512);
    g.leave(1);
    assert!(g.results.as_ref().unwrap()[1].is_some());
    for _ in 0..512 {
        g.step()
    }
    assert_eq!(g.remaining, 19200);
    assert!(g.results.is_none());
    assert_eq!(me(&g).stats.kills, 0);
    assert_eq!(me(&g).stats.deaths, 0);
    // The next round plays on the following map and the state flags carry its index.
    assert_eq!(g.map, 1);
    assert!(MAPS[1].spawns().contains(&me(&g).body.p));
    assert_eq!(Encoder::default().encode(&Frame::new(&g, 6400), 0)[1], 38);
    g.remaining = 1;
    g.step();
    g.remaining = 1;
    g.step();
    assert_eq!(g.map, 0);
    assert!(MAPS[0].spawns().contains(&me(&g).body.p));
}
#[test]
fn teammates_are_spared_and_the_team_scores() {
    let mut g = seats([1, 1, 2]);
    place(&mut g, 0, [2., 0., 5.]);
    place(&mut g, 1, [2., 0., 3.]);
    place(&mut g, 2, [2., 0., 1.]);
    drive(&mut g, FIRE, 0, 1);
    // The round passes the teammate in front and eliminates the opponent behind.
    assert_eq!(g.events[0].victim, 2);
    assert_eq!(them(&g).hp, 100);
    assert_eq!(g.players[2].as_ref().unwrap().hp, 0);
    assert_eq!(g.score, [1, 0]);
    // A teammate alone in the line of fire takes nothing from the knife either.
    g.leave(2);
    place(&mut g, 1, [2., 0., 3.8]);
    drive(&mut g, 0, 2, 32);
    assert!(cut(&mut g, FIRE).iter().all(|(_, e)| e.victim == NONE));
    assert_eq!(them(&g).hp, 100);
    // Team points outlive the scorer until the next round.
    g.leave(0);
    assert_eq!(g.score, [1, 0]);
    g.remaining = 1;
    g.step();
    let frame = Encoder::default().encode(&Frame::new(&g, 6400), 1);
    assert_eq!(&frame[81..89], &[1, 1, 0, 0, 0, 1, 1, 1]);
    g.remaining = 1;
    g.step();
    assert_eq!(g.score, [0, 0]);
    // The pose flags carry the team above the stance bits.
    let frame = Encoder::default().encode(&Frame::new(&g, 6400), 1);
    assert_eq!(frame[72], 2 | 1 << 2 | 1 << 5);
}
#[test]
fn teams_hold_eight_each() {
    let mut g = seats([1; SIDE]);
    assert_eq!(g.join("Ninth".into(), 1), Err(3));
    for i in SIDE..N {
        assert_eq!(g.join("Other".into(), 2), Ok(i))
    }
    assert_eq!(g.join("Extra".into(), 2), Err(2));
    assert_eq!([g.side(1), g.side(2)], [SIDE, SIDE]);
    g.leave(3);
    assert_eq!(g.join("Other".into(), 2), Err(3));
    assert_eq!(g.join("Again".into(), 1), Ok(3));
}
#[test]
fn teams_start_from_opposite_halves() {
    let mut g = seats([1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2]);
    for round in 0..40 {
        for _ in 0..2 {
            g.remaining = 1;
            g.step()
        }
        for p in g.players.iter().flatten() {
            let z = p.body.p[2];
            assert_eq!(p.hp, 100);
            assert!(if p.stats.team == 1 { z <= 0. } else { z >= 0. });
        }
        assert_eq!(g.map, (round + 1) % MAPS.len());
    }
    // Opponents holding the home half never see a respawn there or stand close to it.
    let mut g = seats([1, 2, 2, 2, 2]);
    for _ in 0..40 {
        for (id, x) in [(1, -18.), (2, -6.), (3, 6.), (4, 18.)] {
            place(&mut g, id, [x, 3., -14.])
        }
        let p = g.players[0].as_mut().unwrap();
        p.hp = 0;
        p.wake = g.tick + 1;
        g.step();
        let o = eye(me(&g).body.p, false);
        for q in g.players.iter().flatten().skip(1) {
            let delta = sub(eye(q.body.p, false), o);
            assert!(length(delta) > 10. && MAPS[0].trace(o, delta) < 1.)
        }
    }
}
#[test]
fn a_gap_does_not_release_the_trigger() {
    for gap in [0, 3, 4, 40] {
        let mut g = setup();
        drive(&mut g, 0, 1, 20);
        drive(&mut g, FIRE, 1, 20);
        for _ in 0..gap {
            g.step()
        }
        drive(&mut g, FIRE, 1, 20);
        assert_eq!(me(&g).guns.ammo[1], 11, "gap {gap}");
        // A real release and press still fires.
        drive(&mut g, 0, 1, 8);
        drive(&mut g, FIRE, 1, 8);
        assert_eq!(me(&g).guns.ammo[1], 10, "gap {gap}");
    }
}
#[test]
fn a_burst_keeps_the_taps_it_drops() {
    for burst in [6, 7, 10] {
        let mut g = setup();
        drive(&mut g, 0, 1, 20);
        for _ in 0..8 {
            g.step()
        }
        let p = g.players[0].as_mut().unwrap();
        for n in 0..burst {
            let flags = if n == 0 { FIRE | 16 } else { 0 };
            assert!(p.enqueue(cmd(p.last + 1, flags, 1)))
        }
        assert_eq!(p.queue.len(), 6);
        g.step();
        assert_eq!(me(&g).guns.ammo[1], 11, "burst {burst}");
        assert!(!me(&g).body.ground);
    }
}
#[test]
fn a_shot_uses_the_aim_of_its_own_command() {
    let mut g = setup();
    place(&mut g, 0, [2., 0., 5.]);
    drive(&mut g, 0, 0, 5);
    for _ in 0..3 {
        g.step()
    }
    // Two commands run in this tick. The second one turns away.
    let p = g.players[0].as_mut().unwrap();
    assert!(p.enqueue(cmd(p.last + 1, FIRE, 0)));
    let turned = Input {
        yaw: 1.5,
        ..cmd(p.last + 1, 0, 0)
    };
    assert!(p.enqueue(turned));
    g.step();
    assert_eq!(me(&g).input.yaw, 1.5);
    let shot = g.events.iter().find(|e| e.kind == 1).unwrap();
    let [x, _, z] = sub(shot.end, shot.start);
    assert!(z < -1. && x.abs() < 0.1 * -z);
}
#[test]
fn joining_during_results_waits_at_a_spawn() {
    let mut g = setup();
    g.remaining = 1;
    g.step();
    let id = g.join("Late".into(), 0).unwrap();
    let late = |g: &Game| {
        let p = g.players[id].as_ref().unwrap();
        (p.life, p.hp, p.body.p)
    };
    let (life, hp, spot) = late(&g);
    assert_eq!((life, hp), (0, 0));
    assert!(MAPS[0].spawns().contains(&spot));
    for _ in 0..BREAK {
        g.step()
    }
    let (life, hp, spot) = late(&g);
    assert!(life != 0 && hp == 100 && MAPS[1].spawns().contains(&spot));
}
#[test]
fn nicknames_allow_combining_marks() {
    for name in [
        "\u{939}\u{93f}\u{928}\u{94d}\u{926}\u{940}",
        "\u{10d2}\u{10d8}\u{10dd}",
        "Jose\u{301}",
    ] {
        let packet = [&[1, 0], name.as_bytes()].concat();
        assert_eq!(hello(&packet).unwrap().1, name)
    }
    for name in ["a\u{202e}b", "a\u{200b}b", "\u{1f600}"] {
        assert!(hello(&[&[1, 0], name.as_bytes()].concat()).is_none())
    }
}
/// Steps until the grenades are gone and returns every effect about them.
fn settle(g: &mut Game) -> Vec<Event> {
    let mut seen = vec![];
    for _ in 0..1200 {
        g.step();
        seen.extend(g.events.iter().filter(|e| e.kind >= 8).copied());
        if g.nades.is_empty() {
            break;
        }
    }
    seen
}
/// Puts a grenade at rest at a point, about to go off.
fn lay(g: &mut Game, owner: usize, smoke: bool, p: V) {
    let aim = Input {
        pitch: -1.5,
        ..Default::default()
    };
    let mut n = Nade::throw(1, owner, smoke, p, &aim, true, [0.; 3]);
    n.age = R.throw.fuse - 1;
    g.nades.push(n)
}
#[test]
fn a_grenade_is_thrown_once_and_refilled_by_a_new_life() {
    let mut g = setup();
    place(&mut g, 0, [2., 0., 5.]);
    place(&mut g, 1, [20., 0., 18.]);
    drive(&mut g, 0, 3, 20);
    assert_eq!(me(&g).guns.slot, 3);
    // Holding the button only readies it. Letting go throws.
    drive(&mut g, FIRE, 3, 70);
    assert_eq!((me(&g).guns.prime, me(&g).guns.ammo[3]), (1, 1));
    drive(&mut g, 0, 3, 1);
    assert_eq!(g.events[0].kind, 1);
    assert_eq!(g.events[0].weapon, 3);
    assert_eq!(me(&g).guns.ammo[3], 0);
    assert!(g.nades.is_empty());
    drive(&mut g, 0, 3, R.throw.wind as u32);
    assert_eq!(g.nades.len(), 1);
    // Pressing again throws nothing more, and the empty hand cannot be drawn again.
    drive(&mut g, FIRE, 3, 60);
    drive(&mut g, 0, 3, 10);
    assert_eq!(g.nades.len(), 1);
    drive(&mut g, 0, 0, 20);
    drive(&mut g, 0, 3, 40);
    assert_eq!(me(&g).guns.slot, 0);
    let p = g.players[0].as_mut().unwrap();
    p.hp = 0;
    p.wake = g.tick + 1;
    g.step();
    assert_eq!(me(&g).guns.ammo[3..], [1, 1]);
}
#[test]
fn a_throw_flies_further_than_a_lob_and_stays_out_of_walls() {
    for (index, map) in MAPS.iter().enumerate() {
        for spawn in map.spawns() {
            for turn in 0..12 {
                let aim = Input {
                    yaw: turn as f32 * 0.52 - 3.,
                    pitch: (turn % 5) as f32 * 0.3 - 0.6,
                    ..Default::default()
                };
                let from = eye(*spawn, false);
                let mut n = Nade::throw(1, 0, turn % 2 == 0, from, &aim, false, [0.; 3]);
                while !matches!(n.step(map), Act::Burst | Act::Gone) {
                    assert!(!map.solid(n.p, R.throw.size * 0.99), "map {index} {:?}", n.p)
                }
            }
        }
    }
    let far = |lob| {
        let from = [0., 60., 0.];
        let mut n = Nade::throw(1, 0, false, from, &Input::default(), lob, [0.; 3]);
        while n.step(&MAPS[0]) != Act::Burst {}
        length(sub(n.p, from))
    };
    assert!(far(false) > far(true) + 3., "{} {}", far(false), far(true));
}
#[test]
fn an_explosion_fades_with_distance_and_cover_stops_it() {
    let hurt = |dist: f32| {
        let mut g = setup();
        place(&mut g, 0, [20., 0., 18.]);
        place(&mut g, 1, [2., 0., 5.]);
        lay(&mut g, 0, false, [2., 0.07, 5. - dist]);
        let seen = settle(&mut g);
        assert_eq!(seen.iter().filter(|e| e.kind == 8).count(), 1);
        100 - them(&g).hp
    };
    assert_eq!(hurt(0.8), 100);
    assert!((40..80).contains(&hurt(3.)), "{}", hurt(3.));
    assert!((1..30).contains(&hurt(5.5)), "{}", hurt(5.5));
    assert_eq!(hurt(7.), 0);
    // The wall by the middle arch is 1.4 m thick.
    let mut g = setup();
    place(&mut g, 0, [20., 0., 18.]);
    place(&mut g, 1, [4.2, 0., 5.9]);
    lay(&mut g, 0, false, [4.2, 0.07, 8.]);
    assert_eq!(settle(&mut g).len(), 1);
    assert_eq!(them(&g).hp, 100);
}
#[test]
fn an_explosion_spares_teammates_but_not_the_thrower() {
    let mut g = seats([1, 1, 2]);
    place(&mut g, 0, [2., 0., 5.]);
    place(&mut g, 1, [2., 0., 3.]);
    place(&mut g, 2, [3., 0., 4.]);
    lay(&mut g, 0, false, [2., 0.07, 4.]);
    settle(&mut g);
    assert_eq!(them(&g).hp, 100);
    assert_eq!(g.players[2].as_ref().unwrap().hp, 0);
    assert_eq!(me(&g).hp, 0);
    // The opponent counts, the thrower's own death does not.
    assert_eq!((me(&g).stats.kills, me(&g).stats.deaths), (1, 1));
    assert_eq!(g.score, [1, 0]);
}
#[test]
fn smoke_opens_where_it_rests_and_clears() {
    let mut g = setup();
    place(&mut g, 0, [2., 0., 5.]);
    drive(&mut g, 0, 4, 20);
    drive(&mut g, SLASH, 4, 1);
    drive(&mut g, 0, 4, 1);
    assert_eq!(g.events[0].info, 4);
    let mut opened = None;
    for _ in 0..400 {
        g.step();
        if let Some(e) = g.events.iter().find(|e| e.kind == 11) {
            opened = Some(e.end);
            break;
        }
    }
    assert!(opened.unwrap()[1] < 0.1);
    let frame = Frame::new(&g, 6400);
    let b = Encoder::default().encode(&frame, 0);
    // After the header and one or two poses.
    let n = if g.sees(0, 1) { 90 } else { 75 };
    assert_eq!([b[n], b[n + 3], b[n + 4]], [1, 2, 0]);
    for _ in 0..R.throw.cloud - 1 {
        g.step()
    }
    assert_eq!(g.nades.len(), 1);
    g.step();
    assert!(g.nades.is_empty());
    assert_eq!([me(&g).hp, them(&g).hp], [100, 100]);
}
#[test]
fn grenades_leave_with_their_owner_and_the_round() {
    let mut g = setup();
    lay(&mut g, 1, true, [2., 0.07, 5.]);
    g.leave(1);
    assert!(g.nades.is_empty());
    // A room holds ten clouds at most.
    for _ in 0..14 {
        lay(&mut g, 0, true, [2., 0.07, 5.])
    }
    for _ in 0..150 {
        g.step()
    }
    assert_eq!(g.nades.iter().filter(|n| n.open).count(), 10);
    assert_eq!(g.nades.len(), 10);
    g.remaining = 1;
    g.step();
    assert!(g.nades.is_empty());
}
#[test]
fn an_explosion_under_a_low_ceiling_stays_below_it() {
    let mut g = seats([0, 0, 0]);
    place(&mut g, 0, [20., 0., 18.]);
    place(&mut g, 1, [-22., 0., -7.2]);
    place(&mut g, 2, [-22., 2.6, -5.5]);
    // Rising against the underside of the crouch passage, at 1.36 m.
    let aim = Input {
        pitch: 1.4,
        ..Default::default()
    };
    let mut n = Nade::throw(1, 0, false, [-22., 1.299, -5.7], &aim, true, [0.; 3]);
    n.age = R.throw.fuse - 1;
    g.nades.push(n);
    settle(&mut g);
    assert!(them(&g).hp < 60, "{}", them(&g).hp);
    assert_eq!(g.players[2].as_ref().unwrap().hp, 100);
}
#[test]
fn an_attack_keeps_its_button_when_two_commands_share_a_tick() {
    for weapon in [2, 4] {
        let mut g = setup();
        place(&mut g, 0, [2., 0., 5.]);
        drive(&mut g, 0, weapon, 30);
        // The body waits a tick for a late command, which is repaid by running two at once.
        g.step();
        let p = g.players[0].as_mut().unwrap();
        assert!(p.enqueue(cmd(p.last + 1, SLASH, weapon)));
        assert!(p.enqueue(cmd(p.last + 1, 0, weapon)));
        g.step();
        let e = g.events.iter().find(|e| e.kind == 1).unwrap();
        assert_eq!((e.weapon, e.info), (weapon, 4));
    }
}
#[test]
fn a_gap_or_another_weapon_does_not_throw_a_readied_grenade() {
    let mut g = setup();
    place(&mut g, 0, [2., 0., 5.]);
    drive(&mut g, 0, 3, 20);
    drive(&mut g, SLASH, 3, 5);
    // Half a second without any commands.
    for _ in 0..32 {
        g.step();
        assert!(g.events.iter().all(|e| e.kind != 1));
    }
    assert_eq!((me(&g).guns.prime, me(&g).guns.ammo[3]), (2, 1));
    drive(&mut g, 0, 0, 40);
    assert_eq!((me(&g).guns.slot, me(&g).guns.ammo[3]), (0, 1));
    assert!(g.nades.is_empty());
    // It still works afterwards, and leaves the hand shortly after the release.
    drive(&mut g, 0, 3, 20);
    drive(&mut g, SLASH, 3, 5);
    drive(&mut g, 0, 3, 1);
    assert_eq!((g.events[0].kind, g.events[0].info), (1, 4));
    drive(&mut g, 0, 3, R.throw.wind as u32);
    assert_eq!(g.nades.len(), 1);
}
/// Moves sixteen players about at random and compares what they could see with what they were sent.
/// Returns the late sightings, those of them within 15 m, all sightings and the share of opponents sent.
fn patrol(map: usize, ping: u16, ticks: u32) -> (u32, u32, u32, f32) {
    let mut g = seats([0; N]);
    g.map = map;
    for id in 0..N {
        place(&mut g, id, MAPS[map].spawns()[id % MAPS[map].spawns().len()]);
        g.players[id].as_mut().unwrap().stats.ping = ping
    }
    // A client draws itself in the present and the others four ticks behind its latest state.
    let lag = 5 + (ping as usize * 64).div_ceil(1000);
    let mut past = std::collections::VecDeque::new();
    let mut seed = 77u32;
    let mut roll = |n: u32| {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        (seed >> 12) % n
    };
    let mut plan = [cmd(0, 0, 2); N];
    let mut seen = [[true; N]; N];
    let (mut late, mut near, mut all, mut sent) = (0, 0, 0, 0);
    for tick in 0..ticks {
        for id in 0..N {
            if roll(40) == 0 {
                plan[id].yaw = roll(628) as f32 / 100. - 3.14;
                plan[id].flags = [1, 1, 1, 5, 9, 33, 4, 8][roll(8) as usize]
            }
            let p = g.players[id].as_mut().unwrap();
            let jump = if roll(90) == 0 { 16 } else { 0 };
            assert!(p.enqueue(Input {
                seq: p.last + 1,
                flags: plan[id].flags | jump,
                ..plan[id]
            }));
        }
        g.step();
        let bodies = g.players.each_ref().map(|p| p.as_ref().unwrap().body);
        past.push_back((bodies, g.shown()));
        if past.len() <= lag {
            continue;
        }
        let (then, shown) = past.pop_front().unwrap();
        sent += shown.iter().map(|m| m.count_ones() - 1).sum::<u32>();
        for i in (0..N).filter(|i| (i + tick as usize) % 2 == 0) {
            let o = eye(bodies[i].p, bodies[i].duck);
            for j in (0..N).filter(|&j| j != i) {
                let [x, y, z] = then[j].p;
                let h = height(then[j].duck);
                let mut last = 0;
                let visible = [0.1, h / 2., h - 0.1].into_iter().any(|up| {
                    [[0., 0.], [0.25, 0.], [-0.25, 0.], [0., 0.25], [0., -0.25]]
                        .into_iter()
                        .any(|[a, b]| !MAPS[map].blocked(o, [x + a, y + up, z + b], &mut last))
                });
                if visible && !seen[i][j] {
                    all += 1;
                    if shown[i] >> j & 1 == 0 {
                        late += 1;
                        near += (length(sub(then[j].p, o)) < 15.) as u32
                    }
                }
                seen[i][j] = visible
            }
        }
    }
    (late, near, all, sent as f32 / (ticks as usize * N * (N - 1)) as f32)
}
#[test]
fn nobody_steps_out_of_a_corner_unannounced() {
    for (map, ping) in [(0, 5), (0, 60), (1, 5), (1, 60)] {
        let (late, near, all, share) = patrol(map, ping, 1500);
        // The rest are slivers of a head over a far wall, for a tenth of a second at most.
        assert!(all > 300 && late * 50 <= all && near == 0, "{late} of {all}, {near} near");
        assert!(share < 0.5, "{share}")
    }
}
#[test]
fn health_returns_after_a_calm_while() {
    let mut g = setup();
    place(&mut g, 0, [2., 0., 5.]);
    place(&mut g, 1, [2., 0., 1.]);
    // At the chest.
    let hit = |g: &mut Game| {
        let p = g.players[0].as_mut().unwrap();
        let shot = cmd(p.last + 1, FIRE, 0);
        assert!(p.enqueue(Input { pitch: -0.16, ..shot }));
        g.step()
    };
    hit(&mut g);
    assert_eq!(them(&g).hp, 71);
    // Shooting does not hold back one's own recovery, a wound does.
    for _ in 0..R.heal.wait - 1 {
        g.step()
    }
    assert_eq!(them(&g).hp, 71);
    g.step();
    assert_eq!(them(&g).hp, 72);
    for _ in 0..R.heal.every * 5 {
        g.step()
    }
    assert_eq!(them(&g).hp, 77);
    drive(&mut g, 0, 0, 1);
    hit(&mut g);
    let hurt = them(&g).hp;
    assert_eq!(hurt, 77 - 29);
    for _ in 0..R.heal.wait - 1 {
        g.step()
    }
    assert_eq!(them(&g).hp, hurt);
    for _ in 0..R.heal.every * 100 {
        g.step()
    }
    assert_eq!(them(&g).hp, 100);
}
#[test]
fn the_eliminated_learn_who_did_it() {
    let mut g = setup();
    place(&mut g, 0, [2., 0., 5.]);
    place(&mut g, 1, [2., 0., 1.]);
    // The three bytes only follow the header while the recipient is down.
    let told = |g: &Game| {
        let b = Encoder::default().encode(&Frame::new(g, 6400), 1);
        (b[54], [b[60], b[61], b[62]])
    };
    assert_eq!(told(&g).0, 0);
    // At the head, by the second fighter.
    g.players[0].as_mut().unwrap().figure = 1;
    drive(&mut g, FIRE, 0, 1);
    assert_eq!(them(&g).hp, 0);
    assert_eq!(told(&g), (128, [0, 128 | 64, 4]));
    for _ in 0..RESPAWN {
        g.step()
    }
    assert!(them(&g).hp == 100 && them(&g).fall.is_none());
    // One's own grenade names oneself.
    place(&mut g, 1, [2., 0., 1.]);
    let down = Input {
        pitch: -1.5,
        ..cmd(1, 0, 3)
    };
    g.nades.push(Nade::throw(9, 1, false, [2., 0.5, 1.], &down, true, [0.; 3]));
    for _ in 0..=R.throw.fuse {
        g.step()
    }
    assert_eq!(them(&g).hp, 0);
    assert_eq!(told(&g).1[..2], [1, 3]);
}
#[test]
fn a_spawn_protects_until_it_wears_off_or_the_first_attack() {
    let shield = |g: &mut Game, ticks| g.players[1].as_mut().unwrap().shield = ticks;
    let mut g = setup();
    assert_eq!(me(&g).shield, R.shield);
    place(&mut g, 0, [2., 0., 5.]);
    place(&mut g, 1, [2., 0., 1.]);
    g.look();
    // A round stops at the body, but nobody is told of a victim.
    shield(&mut g, 2);
    drive(&mut g, FIRE, 0, 1);
    assert_eq!(them(&g).hp, 100);
    assert_eq!((g.events[0].victim, g.events[0].info), (1, BLOCKED));
    let told = g.notices()[0].for_seat(0).unwrap();
    assert_eq!((told.victim, told.info), (NONE, BLOCKED));
    assert!(told.end[2] > 1. && told.end[2] < 2.);
    // Once it has worn off the same round eliminates.
    drive(&mut g, 0, 0, 30);
    assert_eq!(them(&g).shield, 0);
    drive(&mut g, FIRE, 0, 1);
    assert_eq!(them(&g).hp, 0);
    // Neither the knife nor an explosion gets through.
    place(&mut g, 0, [2., 0., 2.3]);
    place(&mut g, 1, [2., 0., 1.]);
    shield(&mut g, 1000);
    drive(&mut g, 0, 2, 32);
    let hits = cut(&mut g, FIRE);
    assert!(hits.iter().any(|(_, e)| e.kind == 7 && e.info & BLOCKED != 0));
    let down = Input {
        pitch: -1.5,
        ..cmd(1, 0, 3)
    };
    g.nades.push(Nade::throw(9, 0, false, [2., 0.5, 1.], &down, true, [0.; 3]));
    for _ in 0..=R.throw.fuse {
        g.step()
    }
    assert_eq!(them(&g).hp, 100);
    // Moving, reloading and readying a grenade keep the protection. An attack gives it up at once.
    for (weapon, keeps, attack) in [(0, 1 | RELOAD, FIRE), (2, 1, SLASH), (3, FIRE, 0)] {
        let mut g = setup();
        drive(&mut g, 0, weapon, 20);
        g.players[0].as_mut().unwrap().guns.ammo[0] = 29;
        drive(&mut g, keeps, weapon, 5);
        assert!(me(&g).shield > 0, "weapon {weapon}");
        g.players[0].as_mut().unwrap().guns.reload = 0;
        drive(&mut g, attack, weapon, 1);
        assert_eq!(me(&g).shield, 0, "weapon {weapon}");
    }
}
#[test]
fn votes_choose_the_next_map() {
    assert_eq!(vote(&[4, 1]), Some(1));
    for raw in [&[4][..], &[4, MAPS_LEN as u8], &[4, 0, 0], &[2, 0]] {
        assert_eq!(vote(raw), None)
    }
    let mut g = seats([0, 0, 0]);
    let turn = |g: &mut Game| {
        g.remaining = 1;
        g.step()
    };
    // Votes during a round do not count.
    g.vote(0, 0);
    turn(&mut g);
    assert_eq!((g.votes(), g.next()), ([0, 0], 1));
    g.vote(0, 0);
    assert_eq!((g.votes(), g.next()), ([1, 0], 0));
    // Between equals the rotation decides.
    g.vote(1, 1);
    assert_eq!((g.votes(), g.next()), ([1, 1], 1));
    // A later vote replaces the first one, and a player who leaves takes theirs along.
    g.vote(1, 0);
    g.vote(2, 1);
    assert_eq!((g.votes(), g.next()), ([2, 1], 0));
    let frame = Encoder::default().encode(&Frame::new(&g, 6400), 2);
    assert_eq!(&frame[60..64], &[0, 1, 2, 1]);
    g.leave(1);
    assert_eq!(g.next(), 1);
    g.vote(2, 0);
    turn(&mut g);
    assert_eq!((g.map, g.votes()), (0, [0, 0]));
    assert!(MAPS[0].spawns().contains(&me(&g).body.p));
    // Without votes the rotation goes on.
    turn(&mut g);
    turn(&mut g);
    assert_eq!(g.map, 1);
}
/// Eliminates the second player, who stands on the spot, with what they still carry.
fn fell(g: &mut Game, p: V, ammo: [u8; SLOTS], reserve: [u8; SLOTS]) {
    place(g, 0, [p[0], 0., p[2] + 4.]);
    place(g, 1, p);
    let q = g.players[1].as_mut().unwrap();
    q.guns.ammo = ammo;
    q.guns.reserve = reserve;
    q.hp = 1;
    drive(g, 0, 0, 30);
    drive(g, FIRE, 0, 1);
    assert_eq!(them(g).hp, 0);
}
#[test]
fn the_fallen_leave_their_grenades_and_rounds() {
    let mut g = setup();
    fell(&mut g, [2., 0., 1.], [10, 12, 0, 1, 1], [20, 60, 0, 0, 0]);
    assert_eq!((g.loot.len(), g.loot[0].ammo, g.loot[0].nades), (1, [30, 72], [1, 1]));
    // It takes a visit to the place, and only as much is taken as fits.
    let p = g.players[0].as_mut().unwrap();
    p.guns.reserve = [100, 60, 0, 0, 0];
    p.guns.ammo[4] = 2;
    drive(&mut g, 0, 0, 5);
    assert_eq!(g.loot[0].ammo, [30, 72]);
    g.players[0].as_mut().unwrap().body.p = [2., 0., 1.8];
    drive(&mut g, 0, 0, 1);
    let e = g.events.iter().find(|e| e.kind == 12).unwrap();
    assert_eq!((e.actor, e.info), (0, 1 | 4));
    assert_eq!((me(&g).guns.reserve[..2].to_vec(), me(&g).guns.ammo[3..].to_vec()), (vec![120, 60], vec![2, 2]));
    assert_eq!((g.loot[0].ammo, g.loot[0].nades), ([10, 72], [0, 1]));
    // Standing on it with full pockets does nothing more.
    drive(&mut g, 0, 0, 1);
    assert!(g.events.iter().all(|e| e.kind != 12));
    // Five seconds after the elimination it is gone.
    drive(&mut g, 0, 0, R.loot.time as u32 - 9);
    assert_eq!(g.loot.len(), 1);
    drive(&mut g, 0, 0, 1);
    assert!(g.loot.is_empty());
}
#[test]
fn two_grenades_are_thrown_one_after_the_other() {
    let mut g = setup();
    place(&mut g, 0, [2., 0., 5.]);
    g.players[0].as_mut().unwrap().guns.ammo[4] = 2;
    drive(&mut g, 0, 4, 20);
    for left in [1, 0] {
        drive(&mut g, SLASH, 4, 5);
        drive(&mut g, 0, 4, 40);
        assert_eq!((me(&g).guns.slot, me(&g).guns.ammo[4]), (4, left));
    }
    assert_eq!(g.nades.len(), 2);
    // A spent player leaves nothing, and an elimination in the air drops to the ground.
    fell(&mut g, [2., 0., 1.], [0; SLOTS], [0; SLOTS]);
    assert!(g.loot.is_empty());
    fell(&mut g, [2., 1.5, 1.], [5, 0, 0, 0, 0], [0; SLOTS]);
    assert!(g.loot[0].p[1].abs() < 0.001);
}
/// The poses in a state packet, by seat, as the bytes after the header.
fn poses(g: &Game, id: usize) -> Vec<(usize, Vec<u8>)> {
    let b = Encoder::default().encode(&Frame::new(g, 6400), id);
    let mask = u16::from_le_bytes([b[10], b[11]]);
    (0..N).filter(|i| mask >> i & 1 != 0).zip(b[60..].chunks(15).map(Vec::from)).collect()
}
/// Two spots with a house between them.
const APART: [V; 2] = [[-11., 0., -3.], [-11., 0., -19.]];
#[test]
fn opponents_behind_walls_are_not_sent() {
    for (teams, known) in [([0, 0], false), ([1, 2], false), ([1, 1], true)] {
        let mut g = seats(teams);
        for id in 0..2 {
            assert!(MAPS[0].clear(APART[id], R.height));
            place(&mut g, id, APART[id])
        }
        g.players[1].as_mut().unwrap().hp = 40;
        for _ in 0..20 {
            g.step()
        }
        assert_eq!(poses(&g, 0).len(), 1 + known as usize);
        if known {
            // Teammates are always known, health included.
            assert_eq!(poses(&g, 0)[1].1[13], 40);
            continue;
        }
        // In the open an opponent is sent, but not how hurt they are.
        g.players[1].as_mut().unwrap().body.p = [-11., 0., -1.];
        g.step();
        g.step();
        assert_eq!(poses(&g, 0)[1].1[13], 1);
        assert_eq!(poses(&g, 1)[1].1[13], 40);
        // It takes a moment to forget them again.
        g.players[1].as_mut().unwrap().body.p = APART[1];
        g.step();
        g.step();
        assert_eq!(poses(&g, 0).len(), 2);
        for _ in 0..16 {
            g.step()
        }
        assert_eq!(poses(&g, 0).len(), 1);
    }
}
#[test]
fn effects_do_not_give_away_who_is_out_of_sight() {
    let mut g = setup();
    for id in 0..2 {
        place(&mut g, id, APART[id])
    }
    g.players[1].as_mut().unwrap().body.p[0] = -11.4;
    for _ in 0..20 {
        g.step()
    }
    let told = |g: &mut Game, e: Event| {
        g.events = vec![e];
        g.notices()[0].for_seat(0)
    };
    let start = eye(them(&g).body.p, false);
    let step = Event {
        kind: 4,
        actor: 1,
        victim: NONE,
        start,
        ..Default::default()
    };
    // A step close by is heard, from about there.
    let e = told(&mut g, step).unwrap();
    assert_eq!((e.start, e.info & 8), ([-12., 2., -20.], 8));
    // One far away is not.
    let far = Event {
        start: [20., 1.6, 19.],
        ..step
    };
    assert!(told(&mut g, far).is_none());
    // A shot is, and ends where it did unless that is an unseen player.
    let shot = Event {
        kind: 1,
        end: [3.3, 1.1, 4.7],
        ..far
    };
    let e = told(&mut g, shot).unwrap();
    assert_eq!((e.start, e.end, e.info), ([20., 2., 20.], shot.end, 8));
    let e = told(&mut g, Event { actor: 0, victim: 1, ..shot }).unwrap();
    assert_eq!((e.start, e.end, e.info), (shot.start, shot.end, 0));
    // In the open nothing is held back.
    g.players[1].as_mut().unwrap().body.p = [-11., 0., -1.];
    g.step();
    g.step();
    assert_eq!(told(&mut g, step).unwrap().start, start);
    // Everyone reads about an elimination anywhere, but only roughly where.
    let mut g = seats([0; 3]);
    place(&mut g, 0, APART[0]);
    place(&mut g, 1, APART[1]);
    place(&mut g, 2, [-14., 0., -18.]);
    for _ in 0..20 {
        g.step()
    }
    let kill = Event {
        kind: 7,
        actor: 1,
        weapon: 2,
        victim: 2,
        info: 2,
        start: [-11.3, 1.6, -18.],
        end: [-13.7, 1.3, -18.],
    };
    for figure in [0, 1] {
        g.players[1].as_mut().unwrap().figure = figure;
        assert_eq!(told(&mut g, kill).unwrap().info, 2 | 8 | 16 | figure << 5);
    }
    // Only an elimination tells which fighter is behind it.
    assert_eq!(told(&mut g, Event { kind: 1, weapon: 0, info: 0, ..kill }).unwrap().info & 32, 0);
}
#[test]
fn smoke_hides_players_on_the_server_too() {
    let mut g = setup();
    place(&mut g, 0, [2., 0., 9.]);
    place(&mut g, 1, [2., 0., -1.]);
    let mut cloud = Nade::throw(9, 0, true, [2., 0.06, 4.], &cmd(0, 0, 0), true, [0.; 3]);
    cloud.open = true;
    g.nades.push(cloud);
    let mut hidden = vec![];
    for _ in 0..R.throw.cloud - 1 {
        g.step();
        hidden.push(!g.sees(0, 1))
    }
    // Not while it fills or thins out.
    assert!(!hidden[60] && hidden[100] && hidden[600]);
    assert!(!hidden[R.throw.cloud as usize - 120]);
    // A step to the side is enough to look past it.
    let mut g = setup();
    place(&mut g, 0, [2., 0., 9.]);
    place(&mut g, 1, [2., 0., -1.]);
    cloud.p[0] = 6.5;
    cloud.age = 200;
    g.nades.push(cloud);
    for _ in 0..40 {
        g.step()
    }
    assert!(g.sees(0, 1));
}
#[test]
fn a_grenade_is_sent_once_it_comes_into_sight() {
    let mut g = setup();
    place(&mut g, 0, APART[1]);
    place(&mut g, 1, APART[0]);
    drive(&mut g, 0, 3, 20);
    drive(&mut g, FIRE, 3, 1);
    drive(&mut g, 0, 3, R.throw.wind as u32 + 1);
    // Thrown away from the house on its far side.
    assert_eq!((g.nades.len(), g.nades[0].seen), (1, 1));
}
