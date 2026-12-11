import { clone, type WorldDocument, type WorldObject } from '../../../packages/content/maps/world-document'

interface ObjectChange { id:string; before?:WorldObject; after?:WorldObject; index:number }
interface Edit { label:string; changes:ObjectChange[]; landscape?:{ before:WorldDocument['landscape']; after:WorldDocument['landscape'] } }

/** Transactions coalesce a gizmo drag or brush stroke into one undo operation. */
export class EditorState {
  private before?: WorldDocument
  private label = ''
  private undoStack: Edit[] = []
  private redoStack: Edit[] = []
  onChange: (ids?:string[], landscapeChanged?:boolean) => void = () => {}
  saved = ''
  constructor(public document: WorldDocument) { this.saved = JSON.stringify(document) }
  get dirty() { return JSON.stringify(this.document) !== this.saved }
  get canUndo() { return this.undoStack.length > 0 }
  get canRedo() { return this.redoStack.length > 0 }
  begin(label:string) { if (!this.before) { this.before = clone(this.document); this.label = label } }
  commit() {
    if (!this.before) return
    const old = new Map(this.before.objects.map((o,i) => [o.id,{ object:o, index:i }]))
    const current = new Map(this.document.objects.map(o => [o.id,o]))
    const changes: ObjectChange[] = []
    for (const [id,entry] of old) if (JSON.stringify(entry.object) !== JSON.stringify(current.get(id)))
      changes.push({ id,before:entry.object,after:clone(current.get(id)),index:entry.index })
    this.document.objects.forEach((o,index) => { if (!old.has(o.id)) changes.push({ id:o.id,after:clone(o),index }) })
    const landscape = JSON.stringify(this.before.landscape) === JSON.stringify(this.document.landscape) ? undefined
      : { before:this.before.landscape,after:clone(this.document.landscape) }
    if (changes.length || landscape) {
      this.undoStack.push({ label:this.label, changes, landscape }); this.redoStack = []
      if (this.undoStack.length > 60) this.undoStack.shift()
    }
    this.before = undefined
    this.onChange(changes.map(c => c.id),!!landscape)
  }
  edit(label:string, change:() => void) { this.begin(label); change(); this.commit() }
  undo() { this.travel(this.undoStack,this.redoStack,false) }
  redo() { this.travel(this.redoStack,this.undoStack,true) }
  private travel(from:Edit[],to:Edit[],forward:boolean) {
    const edit = from.pop(); if (!edit) return
    for (const change of edit.changes) {
      const at = this.document.objects.findIndex(o => o.id === change.id)
      if (at >= 0) this.document.objects.splice(at,1)
      const object = forward ? change.after : change.before
      if (object) this.document.objects.splice(Math.min(change.index,this.document.objects.length),0,clone(object))
    }
    if (edit.landscape) this.document.landscape = clone(forward ? edit.landscape.after : edit.landscape.before)
    to.push(edit); this.onChange(edit.changes.map(c => c.id),!!edit.landscape)
  }
}
