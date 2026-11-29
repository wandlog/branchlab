import {
  ArrowDown, ArrowUpRight, BookOpen, Check, ChevronRight, CircleAlert, FlaskConical, GitBranch, GitCommitHorizontal, GitFork,
  History, Layers3, ScanSearch, Settings2, Sparkles, Workflow,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { affectedEvents, completeEvent, migrateEventHead, selectLeaf, splitMacroEvent, unresolvedPresets } from '../domain/graph-ops'
import { assertReference, localPath } from '../domain/invariants'
import type { MacroEvent, MicroNode, Proposal, StoreState } from '../domain/schema'
import { initializeWorkspace, messageOf, mutateWorkspace, runTurn, useWorkspaceStore } from '../store/useWorkspaceStore'
import { Composer, type ComposerDraft } from './Composer'
import { DeliveryDialog, SettingsDialog, SplitDialog } from './Dialogs'
import { EventTree, Status } from './EventTree'
import { MarkdownBody, Message } from './Message'
import { WorkspaceLayout } from './WorkspaceLayout'

const starters = [
  { icon: ScanSearch, title: '排查实验问题', content: '我想排查一组实验结果下降的原因。请帮我分析可能的解释和优先验证顺序。' },
  { icon: FlaskConical, title: '设计对照实验', content: '请帮我设计一组对照实验，确保每次只验证一个假设，并给出清晰的判定标准。' },
  { icon: BookOpen, title: '梳理研究证据', content: '我想把已有证据整理成一份研究记录。请帮我区分已有结论、缺失证据和后续待办。' },
]

function eventTrail(data: StoreState, event: MacroEvent) {
  const trail = [{ event, snapshotId: null as string | null }]
  let cursor = event
  while (cursor.parentEventId) {
    const parent = data.events[cursor.parentEventId]
    trail.unshift({ event: parent, snapshotId: cursor.parentSnapshotId })
    cursor = parent
  }
  return trail
}

type DialogKind = { type: 'settings' | 'delivery' } | { type: 'split'; proposal?: Proposal }

export function App() {
  const record = useWorkspaceStore(view => view.record)
  const selectedId = useWorkspaceStore(view => view.selectedEventId)
  const selectEvent = useWorkspaceStore(view => view.selectEvent)
  const loadingError = useWorkspaceStore(view => view.loadingError)
  const busy = useWorkspaceStore(view => view.busy)
  const showTools = useWorkspaceStore(view => view.settings.showToolSteps)
  const [dialog, setDialog] = useState<DialogKind | null>(null)
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  const [composer, setComposer] = useState<ComposerDraft>({ content: '', serial: 0 })
  const scroll = useRef<HTMLDivElement>(null)
  const treeRegion = useRef<HTMLDivElement>(null)
  const followsBottom = useRef(true)

  useEffect(() => { void initializeWorkspace() }, [])
  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(null), notice.error ? 8000 : 4000)
    return () => clearTimeout(timeout)
  }, [notice])

  const data = record?.data
  const event = data && selectedId ? data.events[selectedId] : undefined
  const leaf = data && event?.activeLeafId ? data.nodes[event.activeLeafId] : undefined

  useEffect(() => { followsBottom.current = true }, [selectedId, leaf?.id])
  useEffect(() => {
    if (scroll.current && followsBottom.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [selectedId, leaf?.id, leaf?.content, leaf?.status])

  function notify(text: string, error = false) { setNotice({ text, error }) }
  function close() { setDialog(null) }
  function setDraft(content: string, editNode?: MicroNode) {
    setComposer(current => ({ content, editNode, serial: current.serial + 1 }))
  }
  function openEvent(id: string) {
    if (id === selectedId) return
    setDraft('')
    selectEvent(id)
    window.scrollTo({ top: 0 })
  }
  async function switchLeaf(eventId: string, leafId: string, snapshotId?: string) {
    try {
      await mutateWorkspace(draft => selectLeaf(draft, eventId, leafId, snapshotId))
      if (eventId !== selectedId) openEvent(eventId)
      else setDraft('')
    } catch (error) { notify(messageOf(error), true) }
  }
  function openSnapshot(snapshotId: string) {
    const snapshot = data?.snapshots[snapshotId]
    if (snapshot) void switchLeaf(snapshot.eventId, snapshot.mainLeafId, snapshot.id)
  }
  async function retry(userId: string, propose = false) {
    try { await runTurn({ userId, propose }, () => setDraft('')) }
    catch (error) { notify(messageOf(error), true) }
  }

  if (!data || !event) return <div className="loading-page">
    <Workflow size={30} /><h1>BranchLab</h1>
    <p>{loadingError ?? '正在打开本地工作区…'}</p>
    {loadingError && <button className="secondary-button" onClick={() => void initializeWorkspace()}>重试</button>}
  </div>

  const path = leaf ? localPath(data, leaf.id) : []
  const trail = eventTrail(data, event)
  const activeSnapshot = event.activeSnapshotId ? data.snapshots[event.activeSnapshotId] : undefined
  const versions = Object.values(data.snapshots).filter(snapshot => snapshot.eventId === event.id).sort((a, b) => b.version - a.version)
  const displayedSnapshot = event.viewSnapshotId ? data.snapshots[event.viewSnapshotId]
    : versions.find(snapshot => snapshot.mainLeafId === leaf?.id)
  const isFrozen = Boolean(displayedSnapshot)
  const validLeaf = Boolean(leaf && leaf.status !== 'streaming' && leaf.status !== 'error' && (leaf.status !== 'aborted' || leaf.content.trim()))
  const canSplit = !busy && (validLeaf || Boolean(activeSnapshot))
  const canDeliver = !busy && validLeaf && (activeSnapshot
    ? !path.some(node => node.id === activeSnapshot.mainLeafId)
      && !localPath(data, activeSnapshot.mainLeafId).some(node => node.id === leaf?.id)
    : true)
  const proposalUser = leaf?.role === 'user' ? leaf : leaf?.parentMicroNodeId ? data.nodes[leaf.parentMicroNodeId] : undefined
  const canPropose = !busy && proposalUser && !versions.some(snapshot => snapshot.mainLeafId === proposalUser.id)
  const pendingPresets = !leaf ? unresolvedPresets(data, event) : []
  const candidates = Object.values(data.events).filter(candidate =>
    candidate.id !== event.id && (candidate.status === 'done' || candidate.status === 'locked'))
  const availableRefs = candidates.filter(candidate => {
    try { assertReference(data, event.id, candidate.id); return true } catch { return false }
  })

  return <div className="app-shell">
    <header className="topbar">
      <a href="./" className="brand" onClick={e => { e.preventDefault(); openEvent(data.rootEventId) }}>
        <span className="brand-mark"><Workflow size={19} /></span><span>Branch<span>Lab</span></span>
      </a>
      <span className="topbar-divider" />
      <span className="workspace-label">科研工作台</span>
      <div className="topbar-actions">
        <button className="secondary-button settings-button" onClick={() => setDialog({ type: 'settings' })}><Settings2 size={16} />设置</button>
      </div>
    </header>
    <WorkspaceLayout>
      <main className="chat-pane">
        <header className="chat-header">
          <nav aria-label="事件路径" className="breadcrumbs">
            {trail.map(({ event: entry, snapshotId }, index) => <span key={entry.id}>
              {index === 0 ? <Layers3 size={15} /> : <ChevronRight size={13} />}
              {entry.id === event.id ? <strong aria-current="page">{entry.title}</strong>
                : <button onClick={() => snapshotId ? openSnapshot(snapshotId) : openEvent(entry.id)}>
                  {entry.title}{snapshotId && <small>v{data.snapshots[snapshotId].version}</small>}
                </button>}
            </span>)}
          </nav>
          <div className="event-toolbar">
            <Status event={event} />
            {activeSnapshot && <details className="versions">
              <summary><GitCommitHorizontal size={15} />{displayedSnapshot ? `v${displayedSnapshot.version}` : '分支'}<span>HEAD v{activeSnapshot.version}</span></summary>
              <div className="version-popover">{versions.map(version => <button key={version.id} disabled={busy}
                onClick={click => { click.currentTarget.closest('details')?.removeAttribute('open'); openSnapshot(version.id) }}>
                <span>v{version.version} · {version.mode === 'raw' ? '完整路径' : '增量结论'}</span>
                {version.id === activeSnapshot.id && <small>HEAD</small>}
              </button>)}</div>
            </details>}
            {canPropose && <button className="secondary-button toolbar-button" onClick={() => void retry(proposalUser.id, true)}><Sparkles size={14} />建议待办</button>}
            {canDeliver && <button className="secondary-button toolbar-button delivery-button" onClick={() => setDialog({ type: 'delivery' })}>
              {activeSnapshot ? <GitFork size={15} /> : <Check size={15} />}{activeSnapshot ? '切换主分支' : '交付路径'}</button>}
          </div>
        </header>

        <div className="conversation" ref={scroll} onScroll={() => {
          const element = scroll.current
          if (element) followsBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 70
        }}>
          <div className="conversation-inner">
            {event.status === 'isolated' && <div className="isolation-banner">
              <History size={18} /><div><strong>历史隔离事件</strong>
                <p>{event.isolatedReason} {event.parentSnapshotId && `此事件仍继承「${data.events[event.parentEventId!].title}」v${data.snapshots[event.parentSnapshotId].version}。`}</p></div>
            </div>}
            {!path.length ? event.id === data.rootEventId ? <section className="welcome">
              <div className="welcome-mark"><GitBranch size={30} /></div>
              <h1>开启一条研究主线</h1>
              <p>记录推理，在需要时分叉探索。<br />把每个值得追踪的问题留在事件树里。</p>
              <div className="starter-grid">{starters.map(({ icon: Icon, title, content }) => <button key={title} onClick={() => setDraft(content)}>
                <Icon size={17} /><span>{title}</span><ArrowUpRight size={14} />
              </button>)}</div>
            </section> : <section className="welcome event-welcome">
              <div className="welcome-mark"><Workflow size={27} /></div>
              <h1>{event.title}</h1>{event.description && <p>{event.description}</p>}
              {pendingPresets.length > 0 && <div className="pending-notice"><CircleAlert size={16} />待交付：{pendingPresets.map(item => item.title).join('、')}</div>}
            </section> : <div className="message-list">
              {displayedSnapshot?.mode === 'squash' && <details className="historical-summary"><summary>交付结论 · v{displayedSnapshot.version}</summary>
                <MarkdownBody content={displayedSnapshot.squashSummary ?? ''} /></details>}
              {path.map(node => <Message key={node.id} data={data} node={node} busy={busy} showTools={showTools}
                onEdit={node => setDraft(node.content, node)} onRetry={id => void retry(id)}
                onSwitchBranch={id => void switchLeaf(event.id, id)} onUseProposal={proposal => setDialog({ type: 'split', proposal })}
                onReference={openSnapshot} />)}
              {leaf?.role === 'user' && !isFrozen && !busy && <button className="secondary-button continue-reply" onClick={() => void retry(leaf.id)}><ArrowDown size={15} />生成回复</button>}
            </div>}
          </div>
        </div>

        <Composer key={`${event.id}:${composer.serial}`} event={event} leaf={leaf} draft={composer}
          availableRefs={availableRefs} blocked={pendingPresets.length ? '前置事件全部交付后可启动汇聚。' : ''} frozen={isFrozen}
          onCancelEdit={() => { if (composer.editNode) setDraft('') }} onOpenSettings={() => setDialog({ type: 'settings' })}
          onOpenTree={() => treeRegion.current?.scrollIntoView({ behavior: 'smooth' })} />
      </main>
      <div id="event-tree-pane" ref={treeRegion} className="tree-region"><EventTree data={data} selectedId={event.id} canSplit={canSplit}
        path={path} onSelect={openEvent} onOpenSnapshot={openSnapshot}
        onSplit={() => setDialog({ type: 'split' })} /></div>
    </WorkspaceLayout>
    {notice && <div className={`toast ${notice.error ? 'toast-error' : ''}`} role={notice.error ? 'alert' : 'status'}>
      {notice.error ? <CircleAlert size={18} /> : <Check size={18} />}{notice.text}</div>}
    {dialog?.type === 'settings' && <SettingsDialog onClose={close} />}
    {dialog?.type === 'delivery' && leaf && <DeliveryDialog leafId={leaf.id} current={activeSnapshot}
      affected={activeSnapshot ? affectedEvents(data, activeSnapshot.id) : undefined} onClose={close}
      onSubmit={async (mode, summary) => {
        const snapshot = await mutateWorkspace(draft => activeSnapshot
          ? migrateEventHead(draft, event.id, leaf.id, mode, summary) : completeEvent(draft, event.id, leaf.id, mode, summary))
        close()
        notify(`已发布交付快照 v${snapshot.version}。`)
      }} />}
    {dialog?.type === 'split' && <SplitDialog source={event} initial={dialog.proposal} candidates={candidates} onClose={close}
      onSubmit={async (proposal, mode, summary, references) => {
        const children = await mutateWorkspace(draft => splitMacroEvent(draft, {
          ...proposal, sourceEventId: event.id, sourceDeliveryMode: mode, sourceSquashSummary: summary,
          presetRefEventIds: references, createdBy: dialog.proposal ? 'model' : 'human',
        }))
        close()
        notify(`已创建 ${children.length} 个事件。`)
      }} />}
  </div>
}
