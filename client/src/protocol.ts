import { maps } from './physics.ts'
export const scale = 32767 / Math.PI
export type Vec = [number, number, number]
export type Input = { seq: number; flags: number; yaw: number; pitch: number; weapon: number }
export type Body = { p: Vec; v: Vec; duck: boolean; ground: boolean }
export type Pose = {
  life: number
  p: Vec
  yaw: number
  pitch: number
  duck: boolean
  ground: boolean
  /** For an opponent only 1 or 0, alive or eliminated. */
  hp: number
  slot: number
  team: number
  /** Fighter drawn for this life, an index into the characters. */
  figure: number
  /** Cannot be hurt yet after a spawn. */
  shielded: boolean
}
export type Score = {
  id: number
  rank: number
  team: number
  kills: number
  deaths: number
  ping: number
  name: string
}
export type Shot = {
  kind: number
  actor: number
  weapon: number
  victim: number
  /**
   * Bits 3 and 4 mark a start and an end that are only roughly known, near a player out of sight.
   * Bit 5 is the fighter behind an elimination. Bit 6 marks a hit that a shield stopped. It names no victim.
   */
  info: number
  start: Vec
  end: Vec
}
export type Gun = {
  ammo: number[]
  reserve: number[]
  delay: number
  reload: number
  recoil: number
  slot: number
  held: boolean
  want: boolean
  /** A grenade held ready to throw: 0 none, 1 far, 2 a lob. */
  prime: number
}
/** A grenade in flight, 0 a fragmentation one and 1 a smoke, or 2 for an open cloud. */
export type Nade = {
  id: number
  kind: number
  /** Ticks since the throw, or since the cloud opened, to the nearest four. */
  age: number
  p: Vec
}
/** What an eliminated player left behind: grenades of each kind and whether there are any rounds. */
export type Loot = { id: number; frag: number; smoke: number; ammo: boolean; p: Vec }
/** How the recipient was eliminated, and from how many metres. */
export type Fall = { by: number; figure: number; weapon: number; head: boolean; metres: number }
/** Side 0 joins the free-for-all room, 1 and 2 join a team in the other room. */
export function join(name: string, side = 0) {
  return new Uint8Array([1, side, ...new TextEncoder().encode(name)])
}
export function input(i: Input) {
  const b = new DataView(new ArrayBuffer(12))
  b.setUint8(0, 2)
  b.setUint32(1, i.seq, true)
  b.setUint16(5, i.flags, true)
  b.setInt16(7, Math.round(i.yaw * scale), true)
  b.setInt16(9, Math.round(i.pitch * scale), true)
  b.setUint8(11, i.weapon)
  return b.buffer
}
/** Asks for the next map. Only counts during the results, and a later vote replaces it. */
export function vote(map: number) {
  return new Uint8Array([4, map])
}
const decoder = new TextDecoder()
export class Decoder {
  /** Players the server tells about. Opponents out of sight are missing. */
  players: (Pose | undefined)[] = new Array(16)
  scores: Score[] = []
  teams = [0, 0]
  read(buffer: ArrayBuffer) {
    const d = new DataView(buffer)
    let n = 0
    const byte = () => d.getUint8(n++),
      u16 = () => d.getUint16((n += 2) - 2, true),
      i16 = () => d.getInt16((n += 2) - 2, true),
      u32 = () => d.getUint32((n += 4) - 4, true),
      float = () => d.getFloat32((n += 4) - 4, true)
    const vector = (): Vec => [i16() / 100, i16() / 100, i16() / 100]
    const triple = (): Vec => [float(), float(), float()]
    const type = byte()
    if (type === 129) return { type, id: byte(), hz: byte(), rate: byte() } as const
    if (type === 130) return { type, nonce: u32() } as const
    if (type === 255) return { type, reason: byte() } as const
    if (type === 132)
      return {
        type,
        kind: byte(),
        actor: byte(),
        weapon: byte(),
        victim: byte(),
        info: byte(),
        start: vector(),
        end: vector(),
      } as const
    if (type !== 131) throw Error('Unknown packet')
    const flags = byte(),
      tick = u32(),
      remaining = u16(),
      hz = u16() / 100,
      active = u16(),
      changed = u16(),
      ack = u32()
    const p = triple(),
      v = triple(),
      ammo = [byte(), byte(), byte(), byte(), byte()],
      reserve = [byte(), byte(), byte(), byte(), byte()],
      delay = byte(),
      reload = byte(),
      respawn = byte(),
      prime = byte(),
      recoil = float()
    let fall: Fall | undefined
    if (respawn) {
      const by = byte(),
        what = byte(),
        metres = byte()
      if (by !== 255) fall = { by, figure: (what >> 6) & 1, weapon: what & 63, head: what > 127, metres }
    }
    // The map that is ahead for the next round, the recipient's own vote or 255, and the votes for each map.
    const ballot = flags & 1 ? { next: byte(), own: byte(), votes: maps.map(byte) } : undefined
    const players = this.players.slice()
    for (let i = 0; i < 16; i++) {
      if (!(active & (1 << i))) players[i] = undefined
      if (changed & (1 << i)) {
        const life = u16(),
          p = vector(),
          yaw = i16() / scale,
          pitch = i16() / scale,
          b = byte()
        players[i] = {
          life,
          p,
          yaw,
          pitch,
          duck: !!(b & 1),
          ground: !!(b & 2),
          team: (b >> 2) & 3,
          figure: (b >> 4) & 1,
          shielded: !!(b & 32),
          hp: byte(),
          slot: byte(),
        }
      }
    }
    const nades: Nade[] = []
    for (let k = byte(); k > 0; k--) nades.push({ id: u16(), kind: byte(), age: byte() * 4, p: vector() })
    const loot: Loot[] = []
    for (let k = byte(); k > 0; k--) {
      const id = u16(),
        what = byte()
      loot.push({ id, frag: what & 3, smoke: (what >> 2) & 3, ammo: what > 15, p: vector() })
    }
    if (flags & 4) {
      const scores: Score[] = []
      let k = byte()
      const teams = [u16(), u16()]
      for (; k > 0; k--) {
        const id = byte(),
          rank = byte(),
          team = byte(),
          kills = u16(),
          deaths = u16(),
          ping = u16(),
          len = byte()
        const name = decoder.decode(new Uint8Array(buffer, n, len))
        n += len
        scores.push({ id, rank, team, kills, deaths, ping, name })
      }
      this.scores = scores
      this.teams = teams
    }
    if (n !== buffer.byteLength) throw Error('Bad state length')
    this.players = players
    return {
      type,
      results: !!(flags & 1),
      full: !!(flags & 2),
      held: !!(flags & 8),
      want: !!(flags & 16),
      map: flags >> 5,
      tick,
      remaining,
      hz,
      ack,
      p,
      v,
      ammo,
      reserve,
      delay,
      reload,
      respawn,
      prime,
      recoil,
      fall,
      ballot,
      players,
      nades,
      loot,
      scores: this.scores,
      teams: this.teams,
    } as const
  }
}
export type Snapshot = Extract<ReturnType<Decoder['read']>, { type: 131 }>
