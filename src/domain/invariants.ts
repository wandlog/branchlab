import type { MicroNode, StoreState } from './schema'

export function requireValue<T>(value: T | undefined | null, message: string): T {
  if (value == null) throw new Error(message)
  return value
}

export function eventOf(state: StoreState, id: string) {
  return requireValue(state.events[id], '事件不存在。')
}

export function nodeOf(state: StoreState, id: string) {
  return requireValue(state.nodes[id], '消息不存在。')
}

export function snapshotOf(state: StoreState, id: string) {
  return requireValue(state.snapshots[id], '交付快照不存在。')
}

export function localPath(state: StoreState, targetId: string): MicroNode[] {
  const target = nodeOf(state, targetId)
  const visited = new Set<string>()
  const path: MicroNode[] = []
  let cursor: MicroNode | undefined = target
  while (cursor) {
    if (visited.has(cursor.id) || cursor.eventId !== target.eventId) throw new Error('消息路径损坏。')
    visited.add(cursor.id)
    path.push(cursor)
    cursor = cursor.parentMicroNodeId ? nodeOf(state, cursor.parentMicroNodeId) : undefined
  }
  if (path.at(-1)?.role !== 'user') throw new Error('事件路径必须从用户消息开始。')
  return path.reverse()
}

export function traceToRoot(state: StoreState, targetId: string): MicroNode[] {
  const paths: MicroNode[][] = []
  const visited = new Set<string>()
  let cursor: string | null = targetId
  while (cursor) {
    const event = eventOf(state, nodeOf(state, cursor).eventId)
    if (visited.has(event.id)) throw new Error('事件路径存在循环。')
    visited.add(event.id)
    paths.push(localPath(state, cursor))
    if (!event.parentSnapshotId) {
      if (event.id !== state.rootEventId || event.parentEventId) throw new Error('事件缺少父快照。')
      break
    }
    const parent = snapshotOf(state, event.parentSnapshotId)
    if (parent.eventId !== event.parentEventId || nodeOf(state, parent.mainLeafId).eventId !== parent.eventId) {
      throw new Error('父快照和事件路径不匹配。')
    }
    cursor = parent.mainLeafId
  }
  return paths.reverse().flat()
}

export function assertReference(state: StoreState, sourceId: string, targetId: string) {
  const visited = new Set<string>()
  const queue = [targetId]
  for (const id of queue) {
    if (id === sourceId) throw new Error('该引用会造成事件循环。')
    if (visited.has(id)) continue
    visited.add(id)
    const event = eventOf(state, id)
    if (event.parentEventId) queue.push(event.parentEventId)
    queue.push(...event.presetRefEventIds)
    for (const node of Object.values(state.nodes)) {
      if (node.eventId !== id) continue
      for (const referenceId of node.refSnapshotIds) queue.push(snapshotOf(state, referenceId).eventId)
    }
  }
}
