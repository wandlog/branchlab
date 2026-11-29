import { ArrowUp, Link2, Paperclip, Square, X } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import type { MacroEvent, MicroNode } from '../domain/schema'
import { supportsImageInput } from '../runtime/turn-runner'
import { snapshotFile } from '../storage/db'
import { messageOf, runTurn, stopTurn, useWorkspaceStore } from '../store/useWorkspaceStore'
import { modelNames } from './labels'

export interface ComposerDraft {
  content: string
  editNode?: MicroNode
  serial: number
}

export function Composer({ event, leaf, draft, availableRefs, blocked, frozen, onCancelEdit, onOpenSettings, onOpenTree }: {
  event: MacroEvent; leaf?: MicroNode; draft: ComposerDraft; availableRefs: MacroEvent[]; blocked: string; frozen: boolean
  onCancelEdit: () => void; onOpenSettings: () => void; onOpenTree: () => void
}) {
  const [content, setContent] = useState(draft.content)
  const [files, setFiles] = useState<File[]>([])
  const [refs, setRefs] = useState<string[]>([])
  const [error, setError] = useState('')
  const [preparing, setPreparing] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const settings = useWorkspaceStore(view => view.settings)
  const busy = useWorkspaceStore(view => view.busy)
  const unavailable = blocked || (!draft.editNode && (frozen
    ? '当前交付已锁定。可以编辑历史提问或重新生成回复来分叉。'
    : leaf?.status === 'error' ? '请使用上方消息的重新生成按钮重试。'
      : leaf?.role === 'user' ? '请先为当前用户消息生成回复。' : ''))
  const canSend = !unavailable && !preparing && !busy && Boolean(content.trim() || files.length || draft.editNode?.attachmentBlobIds.length)

  async function submit(eventSubmit: FormEvent<HTMLFormElement>) {
    eventSubmit.preventDefault()
    if (!canSend) return
    setPreparing(true)
    setError('')
    try {
      const snapshots = await Promise.all(files.map(snapshotFile))
      await runTurn({
        eventId: event.id, parentId: leaf?.id ?? null, content, refEventIds: refs, files: snapshots, editNodeId: draft.editNode?.id,
      }, () => {
        setContent(''); setFiles([]); setRefs([]); setPreparing(false); onCancelEdit()
      })
    } catch (error) { setError(messageOf(error)) }
    finally { setPreparing(false) }
  }

  return <div className="composer-wrap">
    {draft.editNode && <div className="edit-banner"><span>编辑提问并创建新分支</span>
      <button className="icon-button" onClick={onCancelEdit} aria-label="取消编辑"><X size={15} /></button></div>}
    {unavailable && !busy && <p className="composer-notice">{unavailable}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <form className="composer" onSubmit={submit}>
      <textarea aria-label="输入消息" placeholder={event.parentEventId ? '输入这个事件的下一步…' : '输入一个研究问题…'}
        value={content} rows={2} disabled={Boolean(unavailable) || busy || preparing} onChange={event => setContent(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }
        }} />
      {(files.length > 0 || refs.length > 0) && <div className="composer-chips">
        {files.map((file, index) => <button type="button" className="chip" key={index} onClick={() => setFiles(current => current.filter((_, i) => i !== index))}>
          <Paperclip size={13} />{file.name}<X size={12} /></button>)}
        {refs.map(id => <button type="button" className="chip" key={id} onClick={() => setRefs(current => current.filter(item => item !== id))}>
          <Link2 size={13} />{availableRefs.find(event => event.id === id)?.title}<X size={12} /></button>)}
      </div>}
      {files.some(file => file.type.startsWith('image/')) && settings.config.provider !== 'demo' && !supportsImageInput(settings.config) &&
        <p className="composer-notice inline">当前模型会收到图片的文件信息，原图保存在本地。</p>}
      <div className="composer-actions">
        <div className="composer-tools">
          <input ref={fileInput} type="file" hidden multiple onChange={event => {
            setFiles(current => [...current, ...Array.from(event.target.files ?? [])])
            event.target.value = ''
          }} />
          <button type="button" className="icon-button" aria-label="添加附件" title="添加附件" disabled={busy || Boolean(unavailable)}
            onClick={() => fileInput.current?.click()}><Paperclip size={18} /></button>
          <details className="ref-picker">
            <summary aria-label="引用事件" title="引用事件" className="icon-button" aria-disabled={busy || Boolean(unavailable)}
              onClick={event => { if (busy || unavailable) event.preventDefault() }}><Link2 size={18} /></summary>
            <div className="ref-popover"><strong>引用交付快照</strong>
              {availableRefs.length ? availableRefs.map(event => <label key={event.id}>
                <input type="checkbox" disabled={busy} checked={refs.includes(event.id)} onChange={e => {
                  setRefs(current => e.target.checked ? [...current, event.id] : current.filter(id => id !== event.id))
                }} />{event.title}</label>) : <small>暂无可引用的已交付事件。</small>}
            </div>
          </details>
          <span className="composer-divider" />
          <button type="button" className="model-button" onClick={onOpenSettings}><span />{modelNames[settings.config.provider]}</button>
        </div>
        <div className="composer-primary">
          <span className="key-hint">Enter 发送</span>
          {busy ? <button type="button" className="send-button" aria-label="停止生成" title="停止生成" onClick={stopTurn}><Square size={15} fill="currentColor" /></button>
            : <button className="send-button" type="submit" aria-label="发送消息" title="发送消息" disabled={!canSend}><ArrowUp size={20} /></button>}
        </div>
      </div>
    </form>
    <button className="text-button mobile-tree-link" onClick={onOpenTree}>查看事件树</button>
  </div>
}
