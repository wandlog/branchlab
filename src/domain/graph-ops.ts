import { assertReference, eventOf, localPath, nodeOf, snapshotOf } from './invariants'
import type {
  DeliveryMode, DeliverySnapshot, MacroEvent, MicroNode, ModelConfigSnapshot, Proposal, StoreState, TaskInput, ToolStep,
} from './schema'

const id = () => crypto.randomUUID()

function makeEvent(workspaceId: string, task: TaskInput, source?: DeliverySnapshot, createdBy: MacroEvent['createdBy'] = 'human'): MacroEvent {
  const title = task.title.trim()
  if (!title) throw new Error('请填写事件标题。')
  return {
    id: id(), workspaceId, title, description: task.description.trim(), createdBy, executor: 'human',
    parentEventId: source?.eventId ?? null, parentSnapshotId: source?.id ?? null, presetRefEventIds: [],
    rootMicroNodeId: null, activeLeafId: null, activeSnapshotId: null, status: 'todo',
    createdAt: Date.now(), updatedAt: Date.now(),
  }
}

export function createWorkspace(): StoreState {
  const workspaceId = id()
  const root = makeEvent(workspaceId, { title: '研究主线', description: '' })
  return { workspaceId, rootEventId: root.id, events: { [root.id]: root }, nodes: {}, snapshots: {}, blobs: {} }
}

function publish(state: StoreState, event: MacroEvent, leafId: string, mode: DeliveryMode, summary?: string) {
  const leaf = nodeOf(state, leafId)
  if (leaf.eventId !== event.id || leaf.status === 'error' || leaf.status === 'streaming') {
    throw new Error('请选择本事件中可交付的消息路径。')
  }
  if (leaf.status === 'aborted' && !leaf.content.trim()) throw new Error('请先生成可交付的回答。')
  if (mode === 'squash' && !summary?.trim()) throw new Error('请填写或生成本事件的增量结论。')
  const snapshot: DeliverySnapshot = {
    id: id(), eventId: event.id, mainLeafId: leafId, mode, createdAt: Date.now(),
    version: event.activeSnapshotId ? snapshotOf(state, event.activeSnapshotId).version + 1 : 1,
    squashSummary: mode === 'squash' ? summary?.trim() : undefined,
  }
  state.snapshots[snapshot.id] = snapshot
  const storedEvent = eventOf(state, event.id)
  storedEvent.activeSnapshotId = snapshot.id
  storedEvent.activeLeafId = leaf.id
  storedEvent.viewSnapshotId = snapshot.id
  storedEvent.updatedAt = Date.now()
  return snapshot
}

export function completeEvent(state: StoreState, eventId: string, leafId: string, mode: DeliveryMode, summary?: string) {
  const event = eventOf(state, eventId)
  if (event.activeSnapshotId) throw new Error('该事件已有交付，请使用切换主分支。')
  const snapshot = publish(state, event, leafId, mode, summary)
  if (event.status !== 'isolated') event.status = 'done'
  return snapshot
}

function lockEvent(state: StoreState, event: MacroEvent, mode: DeliveryMode = 'raw', summary?: string) {
  if (!event.activeSnapshotId && !event.activeLeafId) throw new Error('请先开始事件对话。')
  const snapshot = event.activeSnapshotId
    ? snapshotOf(state, event.activeSnapshotId)
    : publish(state, event, event.activeLeafId!, mode, summary)
  if (event.status !== 'isolated') event.status = 'locked'
  return snapshot
}

function isSettled(event: MacroEvent) {
  return event.status === 'done' || event.status === 'locked'
}

export function unresolvedPresets(state: StoreState, event: MacroEvent) {
  return event.presetRefEventIds.map(id => eventOf(state, id)).filter(upstream => {
    const available = isSettled(upstream) || (event.status === 'isolated' && upstream.status === 'isolated')
    return !available || !upstream.activeSnapshotId
  })
}

function resolvePresets(state: StoreState, event: MacroEvent) {
  const [unresolved] = unresolvedPresets(state, event)
  if (unresolved) throw new Error(`请先完成「${unresolved.title}」。`)
  return event.presetRefEventIds.map(id => {
    return eventOf(state, id).activeSnapshotId!
  })
}

export function splitMacroEvent(state: StoreState, input: Proposal & {
  sourceEventId: string
  sourceDeliveryMode: DeliveryMode
  sourceSquashSummary?: string
  createdBy: MacroEvent['createdBy']
  presetRefEventIds?: string[]
}) {
  const source = eventOf(state, input.sourceEventId)
  if (!input.subTasks.length && !input.synthesisTask) throw new Error('请添加至少一个待办。')
  for (const task of [...input.subTasks, ...(input.synthesisTask ? [input.synthesisTask] : [])]) {
    if (!task.title.trim()) throw new Error('请填写每个待办的标题。')
  }
  const presets = [...new Set(input.presetRefEventIds ?? [])]
  for (const refId of presets) {
    if (!isSettled(eventOf(state, refId))) throw new Error('人工汇聚只能选择已交付的事件。')
  }
  const snapshot = lockEvent(state, source, input.sourceDeliveryMode, input.sourceSquashSummary)
  const children = input.subTasks.map(task => makeEvent(state.workspaceId, task, snapshot, input.createdBy))
  if (input.synthesisTask) {
    const synthesis = makeEvent(state.workspaceId, input.synthesisTask, snapshot, input.createdBy)
    synthesis.presetRefEventIds = [...new Set([...children.map(child => child.id), ...presets])]
    children.push(synthesis)
  }
  const nextOrder = Object.keys(state.events).length
  for (const [index, child] of children.entries()) {
    child.order = nextOrder + index
    if (source.status === 'isolated') {
      child.status = 'isolated'
      child.isolatedReason = source.isolatedReason
    }
    state.events[child.id] = child
  }
  return children
}

function append(state: StoreState, eventId: string, parentId: string | null, draft: Pick<MicroNode, 'role' | 'content' | 'status'> & Partial<MicroNode>) {
  const event = eventOf(state, eventId)
  if (parentId) {
    const parent = nodeOf(state, parentId)
    if (parent.eventId !== eventId || parent.role === draft.role || parent.status === 'streaming' || parent.status === 'error') {
      throw new Error('无法从该消息继续，请回到可用的上一轮。')
    }
    const isPublishedLeaf = Object.values(state.snapshots).some(snapshot => snapshot.mainLeafId === parentId)
    if (isPublishedLeaf) throw new Error('交付路径已冻结，请从更早的消息分叉。')
  } else if (draft.role !== 'user') {
    throw new Error('第一条消息必须由用户发出。')
  }
  const node: MicroNode = {
    steps: [], refSnapshotIds: [], attachmentBlobIds: [], ...draft,
    id: id(), eventId, parentMicroNodeId: parentId, hidden: false, createdAt: Date.now(),
  }
  state.nodes[node.id] = node
  event.rootMicroNodeId ??= node.id
  event.activeLeafId = node.id
  delete event.viewSnapshotId
  event.updatedAt = Date.now()
  if (event.status === 'todo') event.status = 'in_progress'
  return node
}

export function addUserMessage(state: StoreState, input: {
  eventId: string; parentId: string | null; content: string; refEventIds?: string[]; attachmentBlobIds?: string[]; editNodeId?: string
}) {
  const event = eventOf(state, input.eventId)
  const edited = input.editNodeId ? nodeOf(state, input.editNodeId) : undefined
  if (edited && (edited.eventId !== event.id || edited.role !== 'user')) throw new Error('请选择要分叉的用户消息。')
  const attachmentBlobIds = [...new Set(input.attachmentBlobIds ?? edited?.attachmentBlobIds ?? [])]
  if (!input.content.trim() && !attachmentBlobIds.length) throw new Error('请输入消息或添加附件。')
  if (attachmentBlobIds.some(blobId => !state.blobs[blobId])) throw new Error('附件快照不存在。')
  const parentId = edited ? edited.parentMicroNodeId : input.parentId
  const presetIds = !parentId && !edited ? resolvePresets(state, event) : []
  const refEvents = [...new Set(input.refEventIds ?? [])].map(refId => eventOf(state, refId))
  for (const reference of refEvents) {
    assertReference(state, event.id, reference.id)
    if (reference.status === 'todo' || reference.status === 'isolated') throw new Error('请选择可交付的引用事件。')
  }
  const refSnapshotIds = [...new Set([
    ...presetIds, ...edited?.refSnapshotIds ?? [],
    ...refEvents.map(reference => lockEvent(state, reference).id),
  ])]
  for (const snapshotId of refSnapshotIds) {
    const reference = eventOf(state, snapshotOf(state, snapshotId).eventId)
    if (isSettled(reference)) reference.status = 'locked'
  }
  return append(state, event.id, parentId, {
    role: 'user', content: input.content.trim(), status: 'completed', refSnapshotIds, attachmentBlobIds,
  })
}

export function startAssistant(state: StoreState, userId: string, modelSnapshot: ModelConfigSnapshot) {
  const user = nodeOf(state, userId)
  if (localPath(state, userId).at(-1)?.role !== 'user') throw new Error('请选择用户消息。')
  return append(state, user.eventId, user.id, { role: 'assistant', content: '', status: 'streaming', modelSnapshot })
}

export function updateStreaming(state: StoreState, nodeId: string, update: {
  content?: string; reasoningContent?: string; steps?: ToolStep[]; status?: 'completed' | 'aborted' | 'error'; errorMessage?: string
}) {
  const node = nodeOf(state, nodeId)
  if (node.status !== 'streaming') throw new Error('该消息已结束，无法修改。')
  Object.assign(node, update)
}

export function selectLeaf(state: StoreState, eventId: string, leafId: string, viewedSnapshotId?: string) {
  const event = eventOf(state, eventId)
  if (nodeOf(state, leafId).eventId !== event.id) throw new Error('该消息不属于当前事件。')
  if (viewedSnapshotId) {
    const snapshot = snapshotOf(state, viewedSnapshotId)
    if (snapshot.eventId !== eventId || snapshot.mainLeafId !== leafId) throw new Error('该交付快照与选中的消息路径不匹配。')
  }
  event.activeLeafId = leafId
  event.viewSnapshotId = viewedSnapshotId
}

export function affectedEvents(state: StoreState, oldSnapshotId: string) {
  const origin = snapshotOf(state, oldSnapshotId).eventId
  const dependents = new Map<string, Set<string>>()
  function add(snapshotId: string, eventId: string) {
    if (!dependents.has(snapshotId)) dependents.set(snapshotId, new Set())
    dependents.get(snapshotId)!.add(eventId)
  }
  for (const event of Object.values(state.events)) {
    if (event.parentSnapshotId) add(event.parentSnapshotId, event.id)
  }
  for (const node of Object.values(state.nodes)) {
    for (const refId of node.refSnapshotIds) add(refId, node.eventId)
  }
  const snapshotsByEvent = Map.groupBy(Object.values(state.snapshots), snapshot => snapshot.eventId)
  const queue = [oldSnapshotId]
  const visited = new Set([origin])
  const affected: MacroEvent[] = []
  for (const snapshotId of queue) {
    for (const dependentId of dependents.get(snapshotId) ?? []) {
      if (visited.has(dependentId)) continue
      visited.add(dependentId)
      const dependent = eventOf(state, dependentId)
      if (dependent.status !== 'isolated') affected.push(dependent)
      queue.push(...(snapshotsByEvent.get(dependentId) ?? []).map(snapshot => snapshot.id))
    }
  }
  return affected
}

export function migrateEventHead(state: StoreState, eventId: string, newLeafId: string, mode: DeliveryMode, summary?: string) {
  const event = eventOf(state, eventId)
  if (!event.activeSnapshotId) throw new Error('请先完成首次交付。')
  const old = snapshotOf(state, event.activeSnapshotId)
  if (localPath(state, newLeafId).some(node => node.id === old.mainLeafId)
    || localPath(state, old.mainLeafId).some(node => node.id === newLeafId)) {
    throw new Error('请选择一条独立的分叉路径。')
  }
  const affected = affectedEvents(state, old.id)
  const current = publish(state, event, newLeafId, mode, summary)
  for (const dependent of affected) {
    dependent.status = 'isolated'
    dependent.isolatedReason = `上游事件「${event.title}」已切换至 v${current.version}。`
    dependent.updatedAt = Date.now()
  }
  return current
}

export function branchSiblings(state: StoreState, node: MicroNode) {
  return Object.values(state.nodes).filter(candidate =>
    !candidate.hidden && candidate.eventId === node.eventId && candidate.parentMicroNodeId === node.parentMicroNodeId,
  ).sort((a, b) => a.createdAt - b.createdAt)
}

export function branchLeaf(state: StoreState, node: MicroNode) {
  let leaf = node
  const visible = Object.values(state.nodes).filter(candidate => !candidate.hidden).sort((a, b) => a.createdAt - b.createdAt)
  const children = Map.groupBy(visible, item => item.parentMicroNodeId)
  while (children.get(leaf.id)?.length) {
    leaf = children.get(leaf.id)!.at(-1)!
  }
  return leaf
}
