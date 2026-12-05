declare const componentValue: unique symbol

export type Entity = string
export type Component<T> = { readonly key: symbol; readonly [componentValue]?: T }

export function component<T>(name: string): Component<T> {
  return { key: Symbol(name) }
}

type Values<Components extends readonly Component<unknown>[]> = {
  -readonly [Index in keyof Components]: Components[Index] extends Component<infer Value> ? Value : never
}

export function compareEntities(left: Entity, right: Entity) {
  return left < right ? -1 : left > right ? 1 : 0
}

interface Column {
  values: Map<Entity, unknown>
  ordered?: Entity[]
}

export class Entities {
  private readonly members = new Map<Entity, Set<symbol>>()
  private readonly disposers = new Map<Entity, () => void>()
  private readonly columns = new Map<symbol, Column>()

  create(id: Entity) {
    if (this.members.has(id)) throw new Error(`Entity already exists: ${id}`)
    this.members.set(id, new Set())
    return id
  }

  has(id: Entity) { return this.members.has(id) }

  /** Register teardown for an entity that owns a process-local resource. */
  onDestroy(id: Entity, dispose: () => void) {
    if (!this.has(id) || this.disposers.has(id)) throw new Error(`Invalid resource owner: ${id}`)
    this.disposers.set(id, dispose)
  }

  set<T>(id: Entity, type: Component<T>, value: NoInfer<T>) {
    const membership = this.members.get(id)
    if (!membership) throw new Error(`Unknown entity: ${id}`)
    let column = this.columns.get(type.key)
    if (!column) {
      column = { values: new Map() }
      this.columns.set(type.key, column)
    }
    if (!column.values.has(id)) column.ordered = undefined
    column.values.set(id, value)
    membership.add(type.key)
    return value
  }

  get<T>(id: Entity, type: Component<T>) {
    return this.columns.get(type.key)?.values.get(id) as T | undefined
  }

  remove(id: Entity, type: Component<unknown>) {
    this.members.get(id)?.delete(type.key)
    return this.deleteValue(id, type.key)
  }

  destroy(id: Entity) {
    const membership = this.members.get(id)
    if (!membership) return false
    for (const key of membership) this.deleteValue(id, key)
    this.members.delete(id)
    const dispose = this.disposers.get(id)
    this.disposers.delete(id)
    dispose?.()
    return true
  }

  private deleteValue(id: Entity, key: symbol) {
    const column = this.columns.get(key)
    if (!column?.values.delete(id)) return false
    column.ordered = undefined
    return true
  }

  clear() {
    for (const id of [...this.members.keys()].sort(compareEntities)) this.destroy(id)
    this.columns.clear()
  }

  // A query captures rows at entry. Changes to membership affect the next query.
  // Systems may mutate sampled component values, then commit removals at the phase boundary.
  query<const Components extends readonly [Component<unknown>, ...Component<unknown>[]]>(
    ...types: Components
  ): [Entity, ...Values<Components>][] {
    const columns: Column[] = []
    let smallest: Column | undefined
    for (const type of types) {
      const column = this.columns.get(type.key)
      if (!column?.values.size) return []
      if (!smallest || column.values.size < smallest.values.size) smallest = column
      columns.push(column)
    }
    const rows: [Entity, ...Values<Components>][] = []
    capture: for (const id of orderedIds(smallest!)) {
      const row: unknown[] = [id]
      for (const { values } of columns) {
        const value = values.get(id)
        if (value === undefined && !values.has(id)) continue capture
        row.push(value)
      }
      rows.push(row as [Entity, ...Values<Components>])
    }
    return rows
  }

  values<T>(type: Component<T>): T[] {
    const column = this.columns.get(type.key)
    return column ? orderedIds(column).map(id => column.values.get(id) as T) : []
  }
}


function orderedIds(column: Column) {
  return column.ordered ??= [...column.values.keys()].sort(compareEntities)
}
