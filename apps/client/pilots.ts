export const pilots = [
  { name: 'Amber', color: 0xdd9651 }, { name: 'Teal', color: 0x52b6a4 },
  { name: 'Blue', color: 0x678dcf }, { name: 'Coral', color: 0xe07c67 },
  { name: 'Olive', color: 0xa5a34f }, { name: 'Violet', color: 0xac83c3 },
  { name: 'Cyan', color: 0x69b3d1 }, { name: 'Rose', color: 0xc5809d },
]

let callsignOf: (id: string) => string | undefined = () => undefined

/** Where chosen callsigns come from; seat names fill in for pilots without one. */
export function useCallsigns(lookup: (id: string) => string | undefined) { callsignOf = lookup }

export function pilotName(seat: number, id: string, self: string) {
  return (callsignOf(id) ?? pilots[seat].name) + (id === self ? ' · You' : id.startsWith('bot-') ? ' · Bot' : '')
}
