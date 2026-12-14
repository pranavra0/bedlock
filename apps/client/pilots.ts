export const pilots = [
  { name: 'Amber', color: 0xdd9651 }, { name: 'Teal', color: 0x52b6a4 },
  { name: 'Blue', color: 0x678dcf }, { name: 'Coral', color: 0xe07c67 },
  { name: 'Olive', color: 0xa5a34f }, { name: 'Violet', color: 0xac83c3 },
  { name: 'Cyan', color: 0x69b3d1 }, { name: 'Rose', color: 0xc5809d },
  { name: 'Mint', color: 0x64daac }, { name: 'Gold', color: 0xeac555 },
  { name: 'Indigo', color: 0x8071cb }, { name: 'Peach', color: 0xffb88e },
  { name: 'Jade', color: 0x40a66a }, { name: 'Lilac', color: 0xd0aafd },
  { name: 'Sky', color: 0x80caff }, { name: 'Ruby', color: 0xd34d65 },
  { name: 'Lime', color: 0xb6d862 }, { name: 'Orchid', color: 0xd566c8 },
  { name: 'Ocean', color: 0x438cae }, { name: 'Copper', color: 0xc37448 },
  { name: 'Pearl', color: 0xf4e8de }, { name: 'Cherry', color: 0xf4688d },
  { name: 'Slate', color: 0x8994ac }, { name: 'Sand', color: 0xd5b489 },
]

let callsignOf: (id: string) => string | undefined = () => undefined

/** Where chosen callsigns come from; seat names fill in for pilots without one. */
export function useCallsigns(lookup: (id: string) => string | undefined) { callsignOf = lookup }

export function pilotName(seat: number, id: string, self: string) {
  return (callsignOf(id) ?? pilots[seat].name) + (id === self ? ' · You' : id.startsWith('bot-') ? ' · Bot' : '')
}
