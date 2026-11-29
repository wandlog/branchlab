import { eventOf, localPath, nodeOf, requireValue, snapshotOf } from './invariants'
import type { BlobSnapshot, DeliverySnapshot, MicroNode, StoreState } from './schema'

export interface ApiMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
  images?: { mimeType: string; data: ArrayBuffer }[]
}

type PathEntry = { eventId: string; nodes: MicroNode[] } | { eventId: string; summary: string }

function snapshotPath(state: StoreState, id: string | null): PathEntry[] {
  const path: PathEntry[] = []
  const seen = new Set<string>()
  while (id) {
    const snapshot = snapshotOf(state, id)
    if (seen.has(id)) throw new Error('交付快照路径存在循环。')
    seen.add(id)
    const event = eventOf(state, snapshot.eventId)
    path.push(snapshot.mode === 'squash'
      ? { eventId: event.id, summary: requireValue(snapshot.squashSummary, '缺少增量结论。') }
      : { eventId: event.id, nodes: localPath(state, snapshot.mainLeafId) })
    id = event.parentSnapshotId
  }
  return path.reverse()
}

const xml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

function block(tag: string, title: string, content: string) {
  return `<${tag} title="${xml(title)}">\n${content}\n</${tag}>`
}

function canProject(node: MicroNode) {
  return node.status !== 'error' && node.status !== 'streaming' && (node.role === 'user' || Boolean(node.content.trim()))
}

function attachmentText(blob: BlobSnapshot) {
  if (typeof blob.data === 'string') return blob.data
  if (/^(text\/|application\/(json|xml|javascript|x-yaml))/.test(blob.mimeType)
    || /\.(csv|tsv|log|txt|md|tex|py|js|ts|json|yaml|yml|r|c|cpp|h|sh|ps1|sql|ipynb)$/i.test(blob.filename)) {
    return new TextDecoder().decode(blob.data)
  }
  return ''
}

function attachments(state: StoreState, node: MicroNode) {
  return node.attachmentBlobIds.map(id => requireValue(state.blobs[id], '缺少附件快照。'))
}

function attachmentBlock(blob: BlobSnapshot) {
  return block('attachment', blob.filename, xml(attachmentText(blob) || `已保存文件快照（${blob.mimeType}）`))
}

function referenceBlock(state: StoreState, snapshot: DeliverySnapshot, included: Set<string>, images: NonNullable<ApiMessage['images']>) {
  const parts: string[] = []
  for (const entry of snapshotPath(state, snapshot.id)) {
    if (included.has(entry.eventId)) continue
    included.add(entry.eventId)
    const title = eventOf(state, entry.eventId).title
    if ('summary' in entry) {
      parts.push(block('event_summary', title, xml(entry.summary)))
      continue
    }
    const turns: string[] = []
    for (const node of entry.nodes.filter(canProject)) {
      for (const refId of node.refSnapshotIds) {
        const nested = snapshotOf(state, refId)
        if (!included.has(nested.eventId)) turns.push(referenceBlock(state, nested, included, images))
      }
      const blobs = attachments(state, node)
      collectImages(blobs, images)
      turns.push(`[${node.role}] ${xml(node.content)}`, ...blobs.map(attachmentBlock))
    }
    parts.push(block('event_history', title, turns.join('\n\n')))
  }
  return block('context_ref', eventOf(state, snapshot.eventId).title, parts.join('\n\n'))
}

function collectImages(blobs: BlobSnapshot[], images: NonNullable<ApiMessage['images']>) {
  for (const blob of blobs) {
    if (blob.mimeType.startsWith('image/') && typeof blob.data !== 'string') {
      images.push({ mimeType: blob.mimeType, data: blob.data })
    }
  }
}

function coalesce(messages: ApiMessage[], message: ApiMessage) {
  const previous = messages.at(-1)
  if (previous?.role === message.role) {
    previous.content += `\n\n${message.content}`
    if (message.images?.length) previous.images = [...(previous.images ?? []), ...message.images]
  } else {
    messages.push(message)
  }
}

export function compileContext(state: StoreState, targetId: string, system?: string): ApiMessage[] {
  const target = nodeOf(state, targetId)
  const event = eventOf(state, target.eventId)
  const path: PathEntry[] = [
    ...snapshotPath(state, event.parentSnapshotId),
    { eventId: event.id, nodes: localPath(state, targetId) },
  ]
  const included = new Set(path.map(entry => entry.eventId))
  const output: ApiMessage[] = system ? [{ role: 'system', content: system }] : []
  let pending: string[] = []
  for (const entry of path) {
    const owner = eventOf(state, entry.eventId)
    if ('summary' in entry) {
      pending.push(block('event_summary', owner.title, xml(entry.summary)))
      continue
    }
    if (owner.description) pending.push(block('event_task', owner.title, xml(owner.description)))
    for (const node of entry.nodes.filter(canProject)) {
      if (node.role === 'assistant') {
        coalesce(output, { role: 'assistant', content: node.content })
        continue
      }
      const images: NonNullable<ApiMessage['images']> = []
      for (const refId of node.refSnapshotIds) {
        const reference = snapshotOf(state, refId)
        if (!included.has(reference.eventId)) pending.push(referenceBlock(state, reference, included, images))
      }
      const blobs = attachments(state, node)
      collectImages(blobs, images)
      const content = [...pending, ...blobs.map(attachmentBlock), node.content].filter(Boolean).join('\n\n')
      coalesce(output, { role: 'user', content, ...(images.length ? { images } : {}) })
      pending = []
    }
  }
  return output
}
