import saved from './edits/paradiso.json'
import { parseDocument, mapWithDocument } from './world-document'
import { paradiso, paradisoFallDeath } from './paradiso/island'

/** One checked-in document feeds server physics, prediction, rendering and the editor. */
export const paradisoDocument = parseDocument(saved)
let map: ReturnType<typeof mapWithDocument> | undefined
export const editedParadisoMap = () => map ??= mapWithDocument(paradiso().map, paradisoDocument, paradisoFallDeath)
