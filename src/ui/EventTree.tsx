import { ChevronDown, ChevronRight, Focus, GitBranch, History, Link2, Minus, Plus, Scan, Workflow } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { MacroEvent, MicroNode, StoreState } from '../domain/schema'
import { statusLabels } from './labels'

export function Status({ event }: { event: MacroEvent }) {
  return <span className={`status status-${event.status}`}><i />{statusLabels[event.status]}</span>
}

const nodeWidth = 108
const nodeHeight = 66
const columnGap = 13
const rowGap = 45
const padding = 12

interface PositionedEvent {
  event: MacroEvent
  x: number
  y: number
  childCount: number
}

interface ReferenceEdge {
  from: string
  to: string
}

function layoutTree(events: MacroEvent[], collapsed: Set<string>, selectedId: string) {
  const known = new Set(events.map(event => event.id))
  const children = Map.groupBy(events, event => known.has(event.parentEventId ?? '') ? event.parentEventId : null)
  const points = new Map<string, PositionedEvent>()
  let columns = 0
  let rows = 0

  function place(event: MacroEvent, depth: number) {
    const descendants = children.get(event.id) ?? []
    const visibleChildren = collapsed.has(event.id) ? [] : descendants
    const firstColumn = columns
    rows = Math.max(rows, depth + 1)
    if (visibleChildren.length) {
      for (const child of visibleChildren) place(child, depth + 1)
    } else {
      columns++
    }

    const point: PositionedEvent = {
      event, childCount: descendants.length,
      x: padding + ((firstColumn + columns - 1) / 2) * (nodeWidth + columnGap),
      y: padding + depth * (nodeHeight + rowGap),
    }
    points.set(event.id, point)
  }

  for (const root of children.get(null) ?? []) place(root, 0)

  const activePath = new Set<string>()
  let selected = points.get(selectedId)
  while (selected) {
    activePath.add(selected.event.id)
    selected = points.get(selected.event.parentEventId ?? '')
  }

  return {
    points, activePath,
    width: padding * 2 + columns * nodeWidth + Math.max(0, columns - 1) * columnGap,
    height: padding * 2 + rows * nodeHeight + Math.max(0, rows - 1) * rowGap + 24,
  }
}

function inheritancePath(parent: PositionedEvent, child: PositionedEvent) {
  const startX = parent.x + nodeWidth / 2
  const endX = child.x + nodeWidth / 2
  const startY = parent.y + nodeHeight
  const middleY = startY + rowGap / 2
  return `M ${startX} ${startY} V ${middleY} H ${endX} V ${child.y}`
}

function referencePath(source: PositionedEvent, target: PositionedEvent, lane: number) {
  const startX = source.x + nodeWidth / 2
  const endX = target.x + nodeWidth / 2
  if (source.y === target.y) {
    const baseline = source.y + nodeHeight
    const bend = baseline + 20 + (lane % 3) * 7
    return `M ${startX - 17} ${baseline} C ${startX - 17} ${bend}, ${endX - 17} ${bend}, ${endX - 17} ${baseline + 2}`
  }

  const rightward = endX > startX
  const start = source.x + (rightward ? nodeWidth : 0)
  const end = target.x + (rightward ? 0 : nodeWidth)
  const track = Math.abs(start - end) < columnGap
    ? Math.max(start, end) + columnGap / 2 : (start + end) / 2
  const startY = source.y + nodeHeight / 2
  const endY = target.y + nodeHeight / 2
  return `M ${start} ${startY} C ${track} ${startY}, ${track} ${endY}, ${end} ${endY}`
}

function TreeGraph({ rows, data, selectedId, references, label, onSelect }: {
  rows: MacroEvent[]; data: StoreState; selectedId: string; references: ReferenceEdge[]; label: string; onSelect: (id: string) => void
}) {
  const [collapsed, setCollapsed] = useState(new Set<string>())
  const [fit, setFit] = useState(true)
  const [viewportWidth, setViewportWidth] = useState(0)
  const viewport = useRef<HTMLDivElement>(null)
  const markerId = useId()
  const graph = useMemo(() => layoutTree(rows, collapsed, selectedId), [rows, collapsed, selectedId])
  const scale = fit && viewportWidth ? Math.min(1, Math.max(0.72, viewportWidth / graph.width)) : 1
  const scrollable = viewportWidth > 0 && graph.width * scale > viewportWidth + 1
  const nodes = [...graph.points.values()].sort((a, b) => a.y - b.y || a.x - b.x)
  const edges = references.flatMap(({ from, to }) => {
    const source = graph.points.get(from)
    const target = graph.points.get(to)
    return source && target ? [{ source, target }] : []
  })

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const observer = new ResizeObserver(() => setViewportWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    setCollapsed(current => {
      const next = new Set(current)
      let parentId = data.events[selectedId]?.parentEventId
      while (parentId) {
        next.delete(parentId)
        parentId = data.events[parentId]?.parentEventId
      }
      return next.size === current.size ? current : next
    })
  }, [data.events, selectedId])

  const selectedX = graph.points.get(selectedId)?.x
  useEffect(() => {
    if (!viewport.current || selectedX === undefined || !scrollable) return
    viewport.current.scrollLeft = (selectedX + nodeWidth / 2) * scale - viewportWidth / 2
  }, [selectedX, scale, viewportWidth, scrollable])

  function toggle(id: string) {
    setCollapsed(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return <section className="event-graph">
    <div className="event-graph-tools">
      <span><i />继承<span className="event-legend-ref" />引用</span>
      {viewportWidth > 0 && graph.width > viewportWidth && <button type="button" className="icon-button graph-scale"
        aria-label="适应宽度" aria-pressed={fit} title={fit ? '查看原始大小' : '适应宽度'} onClick={() => setFit(value => !value)}>
        {fit ? <Scan size={14} /> : <Focus size={14} />}
      </button>}
    </div>
    <div ref={viewport} className="event-graph-viewport" role="group" aria-label={label} tabIndex={scrollable ? 0 : undefined}>
      <div className="event-graph-frame" style={{ width: graph.width * scale, height: graph.height * scale }}>
        <div className="event-graph-plane" style={{ width: graph.width, height: graph.height, transform: `scale(${scale})` }}>
          <svg aria-hidden="true" className="event-graph-edges" width={graph.width} height={graph.height}>
            <defs><marker id={markerId} viewBox="0 0 7 7" refX="6" refY="3.5" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M 0 0 L 7 3.5 L 0 7 z" className="graph-reference-arrow" />
            </marker></defs>
            {nodes.map(child => {
              const parent = graph.points.get(child.event.parentEventId ?? '')
              return parent && <path key={child.event.id} d={inheritancePath(parent, child)}
                className={graph.activePath.has(child.event.id) ? 'graph-edge graph-edge-active' : 'graph-edge'} />
            })}
            {edges.map(({ source, target }, index) => <path key={`${source.event.id}:${target.event.id}`}
              d={referencePath(source, target, index)} className="graph-reference-edge" markerEnd={`url(#${markerId})`} />)}
          </svg>
          {nodes.map(({ event, x, y, childCount }) => {
            const active = event.id === selectedId
            const expanded = !collapsed.has(event.id)
            const snapshot = event.activeSnapshotId ? data.snapshots[event.activeSnapshotId] : undefined
            const Icon = event.presetRefEventIds.length ? Link2 : event.parentEventId ? GitBranch : Workflow
            return <div key={event.id} className="graph-node" style={{ left: x, top: y, width: nodeWidth, height: nodeHeight }}>
              <button type="button" className={`tree-select graph-node-button node-${event.status} ${active ? 'node-selected' : ''} ${graph.activePath.has(event.id) ? 'node-on-path' : ''}`}
                onClick={() => onSelect(event.id)} aria-current={active ? 'page' : undefined} title={event.title}>
                <span className="graph-node-heading"><Icon size={13} /><span className="tree-title">{event.title}</span></span>
                <span className="graph-node-meta"><Status event={event} />{snapshot && <small>v{snapshot.version}</small>}</span>
              </button>
              {childCount > 0 && <button type="button" className="graph-toggle" aria-expanded={expanded}
                aria-label={`${expanded ? '收起' : '展开'}「${event.title}」的子事件`} onClick={() => toggle(event.id)}>
                {expanded ? <Minus size={11} /> : <><Plus size={11} /><span>{childCount}</span></>}
              </button>}
            </div>
          })}
        </div>
      </div>
    </div>
  </section>
}

export function EventTree({ data, selectedId, canSplit, path, onSelect, onOpenSnapshot, onSplit }: {
  data: StoreState; selectedId: string; canSplit: boolean; path: MicroNode[]; onSelect: (id: string) => void
  onOpenSnapshot: (snapshotId: string) => void; onSplit: () => void
}) {
  const [showHistory, setShowHistory] = useState(false)
  const events = Object.values(data.events).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt - b.createdAt)
  const current = events.filter(event => event.status !== 'isolated')
  const history = events.filter(event => event.status === 'isolated')
  const selected = data.events[selectedId]
  const historyOpen = showHistory || selected.status === 'isolated'
  const pinned = [...new Set(path.flatMap(node => node.refSnapshotIds))].map(id => data.snapshots[id])
  const pendingRefs = selected.presetRefEventIds.filter(id => !pinned.some(snapshot => snapshot.eventId === id))
  const references = events.flatMap(event => {
    const upstreamIds = event.id === selectedId ? [...event.presetRefEventIds, ...pinned.map(snapshot => snapshot.eventId)]
      : event.presetRefEventIds
    return [...new Set(upstreamIds)].map(from => ({ from, to: event.id }))
  })

  return <aside className="event-pane" aria-label="事件导航">
    <header className="pane-header">
      <div className="pane-title"><GitBranch size={17} /><h2>事件树</h2><span className="tree-count">{current.length}</span></div>
      <button className="icon-button add-event" disabled={!canSplit} onClick={onSplit} title="新建或拆分事件" aria-label="新建或拆分事件"><Plus size={18} /></button>
    </header>
    <div className="pane-content">
      <TreeGraph rows={current} data={data} selectedId={selectedId} references={references} label="当前事件树" onSelect={onSelect} />
      {(pinned.length > 0 || pendingRefs.length > 0) && <section className="tree-refs">
        <h3><Link2 size={14} />事件引用</h3>
        {pinned.map(snapshot => <button key={snapshot.id} onClick={() => onOpenSnapshot(snapshot.id)}>
          <span className="ref-track" />{data.events[snapshot.eventId].title} · v{snapshot.version}<ChevronRight size={13} />
        </button>)}
        {pendingRefs.map(id => <button key={id} onClick={() => onSelect(id)}>
          <span className="ref-track" />{data.events[id].title}<ChevronRight size={13} />
        </button>)}
      </section>}
      <button className="history-toggle" onClick={() => setShowHistory(!historyOpen)} aria-expanded={historyOpen}
        disabled={selected.status === 'isolated'}><History size={15} />历史隔离分支<span>{history.length}</span>
        {historyOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </button>
      {historyOpen && (history.length
        ? <TreeGraph rows={history} data={data} selectedId={selectedId} references={references} label="历史隔离事件树" onSelect={onSelect} />
        : <p className="history-empty">暂无隔离事件</p>)}
    </div>
    <div className="pane-footer"><span className="local-dot" />浏览器本地工作区</div>
  </aside>
}
