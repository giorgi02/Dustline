/** Sides a player can join, by the index sent on the wire. Side 0 is the free-for-all room. */
export const sides = [
  { name: 'Free-for-all', color: '#ffac27' },
  { name: 'Breachers', color: '#ffac27' },
  { name: 'Nomads', color: '#35d3cf' },
]
/** Seats in one room and in one team. */
export const seats = 16,
  half = seats / 2
/** Character models in loading order. */
export const characters = [
  { code: 'C2', name: 'Breacher' },
  { code: 'C4', name: 'Nomad' },
]
/** A team has its own character. In the free-for-all the server draws one for every life. */
export const characterOf = (team: number, figure: number) => (team ? team - 1 : figure)
