# Dustline binary protocol v2

The HTTP server hosts the game at `/`. GET `/ws/status` returns six bytes: 128, the free-for-all player count, its map index, the map index of the team room and the member counts of team 1 and team 2. Upgrade `/ws` to WebSocket. Each application message is exactly one binary WebSocket message. Use little-endian integers and IEEE-754 f32, packed without alignment bytes. Bit numbers start at the least significant bit. All offsets below are zero-based. Strings use UTF-8 without a terminator. A length in bytes precedes each name in a roster.

Axes are X right, Y up, Z toward the viewer. Positions are in metres and velocity in metres per second. Yaw and pitch are signed radians encoded as round(angle × 32767 / π). Yaw zero faces negative Z. Look direction is (−sin(yaw) cos(pitch), sin(pitch), −cos(yaw) cos(pitch)). Weapon indices are 0 rifle, 1 pistol, 2 knife, 3 fragmentation grenade and 4 smoke grenade. All durations in game packets use 64 Hz ticks unless labeled otherwise.

## Client messages

| Type u8 | Bytes | Payload in order after type |
| --- | ---: | --- |
| 1 Join | 3–50 | u8 side, then the remaining bytes form the nickname. Side 0 enters the free-for-all room, 1 (Breachers) and 2 (Nomads) enter the team room. First application message only. Trim space, then allow 1–16 Unicode alphanumeric characters, combining marks of common scripts, spaces, dots, hyphens or underscores. |
| 2 Input | 12 | u32 sequence at 1, u16 buttons at 5, i16 yaw at 7, i16 pitch at 9, u8 desired weapon at 11 |
| 3 Echo | 5 | u32 nonce copied from type 130 |
| 4 Vote | 2 | u8 map index wanted for the next round. Ignored outside the results phase. A later vote replaces it. An unknown index closes the session. |

Input bits 0 through 9 mean forward, back, left, right, jump, duck, walk, primary fire, reload and secondary attack. The knife slashes and a grenade is lobbed with the secondary attack. The guns have none, and primary fire wins when both are held. A grenade is readied while either is held and thrown by the first command with neither. All other bits must be zero. Yaw −32768 is invalid. Absolute pitch cannot exceed 16200. Sequence starts at one and advances modulo 2³², with a permitted forward gap of 1–4096. No client clocks, player IDs, shot endpoints or gameplay results are accepted. The connection identifies the player. Each command is one fixed step.

## Server messages

| Type u8 | Bytes | Payload after type |
| --- | ---: | --- |
| 129 Welcome | 4 | u8 assigned slot 0–15, u8 simulation Hz, u8 nominal snapshot Hz |
| 130 Ping | 5 | u32 nonce, echoed once for server-measured RTT |
| 131 State | ≥60 | Detailed below |
| 132 Effect | 18 | u8 kind, u8 actor, u8 weapon, u8 victim or 255 for none, u8 info, 3 × i16 origin cm, 3 × i16 endpoint cm |
| 255 Refused | 2 | u8 reason, 1 invalid nickname or side, 2 room full, 3 team full |

Effects are 1 shot or knife strike, 2 reload, 3 switch, 4 step, 5 jump, 6 land, 7 knife contact, 8 explosion, 9 explosion damage, 10 grenade bounce, 11 smoke opening and 12 pickup. For a shot, info bit 0 denotes head contact, bit 1 elimination and bit 2 a knife slash instead of a stab. The endpoint is the first surface, victim intersection or maximum range. A knife strike is sent at the click without a victim. If the blade then touches an opponent or a wall, a contact follows with the same info bits, the victim or 255 for a wall, and the point it touched. A throw is effect 1 as well, sent at the release of the button, with bit 2 for a lob and no victim. An explosion sends one effect 8 with its position at both points, then one effect 9 per player hurt, from the explosion to the closest exposed part of the body, with bit 1 for an elimination. Actor and victim are the same when throwers hurt themselves. Effects 10 and 11 carry the position of the grenade at both points, and effect 12 that of the loot, with info bits 0 to 3 for grenades, smokes, rifle rounds and pistol rounds taken. Info bit 3 of effects 1 to 7 marks a start that is only roughly known, and bit 4 such an end. Both are rounded to a grid of 2 m because the player there is out of the recipient's sight. Info bit 5 of an elimination is the fighter drawn for the actor's life, which names the weapon in the feed when the actor is out of sight. Info bit 6 of effects 1 and 7 marks a hit on a protected player. It hurts nobody and names 255 as its victim. Endpoints of effects 2 to 6 are unused. Death, ammo and scores remain recoverable from state even if a slow receiver misses an effect.

## State layout

| Offset | Type | Field |
| ---: | --- | --- |
| 0 | u8 | 131 |
| 1 | u8 | Bit 0 results phase, bit 1 full update, bit 2 roster included, bit 3 recipient's trigger held, bit 4 recipient's pistol press waiting for its cooldown, bits 5–7 map index |
| 2 | u32 | Simulation tick |
| 6 | u16 | Ticks remaining in this phase |
| 8 | u16 | Measured simulation Hz × 100 |
| 10 | u16 | Mask of the players this recipient is told about |
| 12 | u16 | Changed slot mask |
| 14 | u32 | Last consumed or retired input sequence for recipient |
| 18 | 3 × f32 | Recipient's feet X Y Z |
| 30 | 3 × f32 | Recipient's velocity X Y Z |
| 42 | 5 × u8 | Rounds loaded in each weapon, or grenades left |
| 47 | 5 × u8 | Reserve per weapon |
| 52 | u8 | Attack or switch cooldown |
| 53 | u8 | Reload remaining |
| 54 | u8 | Respawn remaining |
| 55 | f32 | Recoil in radians |
| 59 | u8 | Grenade held ready: 0 none, 1 far, 2 a lob |
| 60 | variable | Optional recap, optional votes, changed poses, grenades, loot, then optional roster |

The recap is present while the respawn field is not zero. It has three bytes: u8 slot of the player who eliminated the recipient or 255 for none, u8 weapon with bit 6 for the fighter drawn for that player's life and bit 7 for a hit to the head, and u8 distance between the two in whole metres. The votes are present in the results phase: u8 map that is ahead for the next round, u8 map the recipient voted for or 255, then one u8 count per map.

Read one 15-byte pose for each set changed bit in increasing slot order. Its fields are u16 life serial (0 for a player who joined during the results and has not spawned yet), 3 × i16 XYZ in centimetres, i16 yaw, i16 pitch, u8 flags (bit 0 duck, bit 1 grounded, bits 2–3 team, 0 in the free-for-all, bit 4 the fighter drawn for this life in the free-for-all, 0 C2 or 1 C4, and always 0 in a team, bit 5 protected after a spawn), u8 health, u8 equipped weapon. The health of an opponent is only 1 or 0, alive or eliminated. Remove slots absent from the mask. Opponents out of sight are absent, so only the roster lists everyone. Retain other unchanged poses. The recipient uses the exact floats in the header to replay unacknowledged commands.

After the poses read a u8 count of grenades and that many 10-byte rows, complete in every state except for grenades in flight that the recipient has not had in sight. Each contains u16 serial, u8 kind (0 fragmentation or 1 smoke in flight, 2 an open cloud), u8 age in units of 4 ticks since the throw or the opening, and 3 × i16 XYZ in centimetres.

Then read a u8 count of loot and that many 9-byte rows. Each contains u16 serial, u8 contents (bits 0–1 grenades, bits 2–3 smokes, bit 4 rifle rounds, bit 5 pistol rounds) and 3 × i16 XYZ in centimetres.

When flag bit 2 is set, replace the roster. Read u8 row count, 2 × u16 team eliminations (zero in the free-for-all) and then that many rows in official rank order. Each contains u8 slot, u8 rank, u8 team, u16 kills, u16 deaths, u16 ping in whole milliseconds, u8 name length and that many bytes of UTF-8. In results the rows are frozen at the round boundary and can differ from current membership.

Map index 0 is Sirocco and 1 is Khamsin. Both builds embed the same map files, so only the index is sent. It changes only in the state that starts a new round, to the map with the most votes. Between equals, or without votes, the first one after the current map wins, wrapping to zero. That state also carries a new life serial for every player, and the client swaps collision and scenery before it replays any command.

Each socket has an independent baseline. Deltas compare with the previous encoded state for that socket. Intermediate simulation frames may be skipped before encoding. The initial state and the next transmitted state after 64 ticks include every pose and the whole roster. This relies on reliable ordered delivery. A replacement transport that may lose or reorder frames needs explicit baseline acknowledgments or self-contained frames.

## Limits and fixtures

The server caps incoming frame and message size at 64 bytes. It closes invalid sessions and limits traffic to 90 messages/s with a burst of 96. Join timeout is seven seconds. Ping runs once a second and eight seconds without a valid reply removes the player. A write may block its own connection for up to 800 ms.

Example input in hex is `02 04 03 02 01 81 01 01 00 ff ff 02`. Sequence is 0x01020304, flags 385, angles +1 and −1 quantization units, desired weapon 2. Rust and TypeScript tests share this byte sequence and an 18-byte shot fixture. The Node integration test also decodes actual Rust snapshots and submits TypeScript inputs.
