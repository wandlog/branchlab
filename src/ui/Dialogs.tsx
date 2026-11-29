import { ArrowRight, GitFork, Link2, LoaderCircle, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { DeliveryMode, DeliverySnapshot, MacroEvent, ModelConfigSnapshot, Proposal, TaskInput } from '../domain/schema'
import { draftSummary, messageOf, useWorkspaceStore } from '../store/useWorkspaceStore'
import { defaultModels, modelNames } from './labels'

export function Dialog({ title, intro, children, onClose }: {
  title: string; intro?: string; children: ReactNode; onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose() }}>
    <div className="dialog-inner">
      <header className="dialog-header"><div><h2 id={titleId}>{title}</h2>{intro && <p>{intro}</p>}</div>
        <button className="icon-button" aria-label="关闭" onClick={onClose}><X size={19} /></button></header>
      {children}
    </div>
  </dialog>
}

export function DeliveryDialog({ leafId, current, affected, onSubmit, onClose }: {
  leafId: string; current?: DeliverySnapshot; affected?: MacroEvent[]
  onSubmit: (mode: DeliveryMode, summary?: string) => Promise<void>; onClose: () => void
}) {
  const [mode, setMode] = useState<DeliveryMode>(current?.mode ?? 'raw')
  const [summary, setSummary] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [drafting, setDrafting] = useState(false)
  const summaryId = useId()
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => { controller.current?.abort() }, [])

  async function generate() {
    const request = new AbortController()
    controller.current = request
    setDrafting(true)
    setError('')
    let draft = ''
    try {
      await draftSummary(leafId, request.signal, delta => { draft += delta })
      if (!draft.trim()) throw new Error('模型返回了空结论。')
      if (!request.signal.aborted) setSummary(draft)
    } catch (error) {
      if (!request.signal.aborted) setError(messageOf(error))
    } finally {
      if (!request.signal.aborted) setDrafting(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try { await onSubmit(mode, summary) } catch (error) { setError(messageOf(error)) }
    finally { setSaving(false) }
  }

  return <Dialog title={current ? '切换主分支' : '交付当前路径'}
    intro={current ? `将当前分支发布为 v${current.version + 1}。旧快照及绑定它的历史仍可查看。` : '保存一份不可变快照，供下游事件继承或引用。'}
    onClose={onClose}>
    <form onSubmit={submit}>
      <fieldset className="radio-group">
        <legend>交付方式</legend>
        <label><input type="radio" name="delivery-mode" checked={mode === 'raw'} onChange={() => setMode('raw')} />
          <span><strong>完整路径 · Raw</strong><small>继承该分支的全部对话。</small></span></label>
        <label><input type="radio" name="delivery-mode" checked={mode === 'squash'} onChange={() => setMode('squash')} />
          <span><strong>增量结论 · Squash</strong><small>交付人工确认的本事件新增结论。</small></span></label>
      </fieldset>
      {mode === 'squash' && <div className="form-label">
        <span><label htmlFor={summaryId}>增量结论</label> <button type="button" className="text-button" disabled={drafting} onClick={() => void generate()}>
          {drafting ? <LoaderCircle className="spin" size={14} /> : <Sparkles size={14} />}{drafting ? '正在起草' : '模型起草'}</button></span>
        <textarea id={summaryId} value={summary} onChange={event => setSummary(event.target.value)} required rows={6} placeholder="记录证据、局限和本事件新增结论…" />
      </div>}
      {affected && <div className="impact"><strong>{affected.length ? `${affected.length} 个事件将移入历史隔离分支` : '当前没有依赖旧快照的事件'}</strong>
        {!!affected.length && <ul>{affected.map(event => <li key={event.id}>{event.title}</li>)}</ul>}</div>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="dialog-actions">
        <button className="secondary-button" type="button" onClick={onClose}>取消</button>
        <button className="primary-button" disabled={saving || drafting} type="submit">{current ? '发布新版本' : '确认交付'}<ArrowRight size={16} /></button>
      </footer>
    </form>
  </Dialog>
}

const blankTask = () => ({ title: '', description: '' })

export function SplitDialog({ source, initial, candidates, onClose, onSubmit }: {
  source: MacroEvent; initial?: Proposal; candidates: MacroEvent[]; onClose: () => void
  onSubmit: (proposal: Proposal, mode: DeliveryMode, summary: string, references: string[]) => Promise<void>
}) {
  const [tasks, setTasks] = useState<TaskInput[]>(initial?.subTasks ?? [blankTask()])
  const [synthesis, setSynthesis] = useState<TaskInput | undefined>(initial?.synthesisTask)
  const [references, setReferences] = useState<string[]>([])
  const [mode, setMode] = useState<DeliveryMode>('raw')
  const [summary, setSummary] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      await onSubmit({ subTasks: tasks, synthesisTask: synthesis }, mode, summary, synthesis ? references : [])
    } catch (error) { setError(messageOf(error)) }
    finally { setSaving(false) }
  }
  return <Dialog title={initial ? '审阅模型待办' : '新建子事件'} intro={`子事件将继承「${source.title}」的交付快照。`} onClose={onClose}>
    <form onSubmit={submit}>
      {tasks.map((task, index) => <fieldset className="task-fields" key={index}>
        <legend>待办 {index + 1}</legend>
        <input aria-label={`待办 ${index + 1} 标题`} placeholder="待办标题" value={task.title} required
          maxLength={100} onChange={event => setTasks(current => current.map((item, i) => i === index ? { ...item, title: event.target.value } : item))} />
        <button className="icon-button" type="button" aria-label={`移除待办 ${index + 1}`}
          onClick={() => setTasks(current => current.filter((_, i) => i !== index))}><Trash2 size={15} /></button>
        <textarea aria-label={`待办 ${index + 1} 任务简述`} placeholder="任务简述" value={task.description} rows={2}
          onChange={event => setTasks(current => current.map((item, i) => i === index ? { ...item, description: event.target.value } : item))} />
      </fieldset>)}
      <div className="split-buttons">
        <button type="button" className="secondary-button" onClick={() => setTasks(current => [...current, blankTask()])}><Plus size={15} />添加待办</button>
        <button type="button" className="secondary-button" onClick={() => setSynthesis(current => current ? undefined : blankTask())}><Link2 size={15} />
          {synthesis ? '移除汇聚事件' : '添加汇聚事件'}</button>
      </div>
      {synthesis && <fieldset className="task-fields synthesis-fields"><legend>汇聚事件</legend>
        <input aria-label="汇聚标题" placeholder="汇聚标题" value={synthesis.title} required maxLength={100}
          onChange={event => setSynthesis({ ...synthesis, title: event.target.value })} />
        <textarea aria-label="汇聚目标" placeholder="汇聚目标" value={synthesis.description} rows={2}
          onChange={event => setSynthesis({ ...synthesis, description: event.target.value })} />
        {!!tasks.length && <small>预设引用本次新建的 {tasks.length} 个待办。</small>}
        <div className="reference-options">
          {candidates.map(event => <label key={event.id}><input type="checkbox" checked={references.includes(event.id)}
            onChange={e => setReferences(current => e.target.checked ? [...current, event.id] : current.filter(id => id !== event.id))} />{event.title}</label>)}
        </div>
      </fieldset>}
      {!source.activeSnapshotId && <label className="form-label"><span>母事件交付方式</span>
        <select value={mode} onChange={event => setMode(event.target.value as DeliveryMode)}>
          <option value="raw">完整路径 · Raw</option><option value="squash">增量结论 · Squash</option>
        </select>
      </label>}
      {!source.activeSnapshotId && mode === 'squash' && <label className="form-label"><span>母事件增量结论</span>
        <textarea value={summary} onChange={event => setSummary(event.target.value)} required rows={4} /></label>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="dialog-actions">
        <button className="secondary-button" type="button" onClick={onClose}>取消</button>
        <button className="primary-button" type="submit" disabled={saving || (!tasks.length && !synthesis)}><GitFork size={16} />创建事件</button>
      </footer>
    </form>
  </Dialog>
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const settings = useWorkspaceStore(view => view.settings)
  const save = useWorkspaceStore(view => view.setSettings)
  const [draft, setDraft] = useState(settings)
  const apiNoteId = useId()
  const { config } = draft
  const setConfig = (update: Partial<ModelConfigSnapshot>) => setDraft(current => ({ ...current, config: { ...current.config, ...update } }))
  return <Dialog title="工作区设置" intro="每条模型回复都会保存生成时使用的模型与参数。" onClose={onClose}>
    <form onSubmit={event => { event.preventDefault(); save({ ...draft, config: { ...config, modelId: config.modelId.trim() } }); onClose() }}>
      <label className="form-label"><span>模型供应商</span>
        <select value={config.provider} onChange={event => {
          const provider = event.target.value as ModelConfigSnapshot['provider']
          setConfig({ provider, modelId: defaultModels[provider], temperature: undefined, maxTokens: undefined })
        }}>
          {Object.entries(modelNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {config.provider === 'demo' ? <p className="form-note">本地演示使用固定示例，可离线验证对话、分支、待办和汇聚流程。</p>
        : <>
          <label className="form-label"><span>模型 ID</span>
            <input value={config.modelId} required onChange={event => setConfig({ modelId: event.target.value })} /></label>
          <label className="form-label"><span>API Key</span>
            <input type="password" autoComplete="off" aria-describedby={apiNoteId} value={draft.apiKeys[config.provider] ?? ''} onChange={event => {
              const value = event.target.value
              setDraft(current => ({ ...current, apiKeys: { ...current.apiKeys, [config.provider]: value } }))
            }} />
          </label>
          <p className="form-note" id={apiNoteId}>密钥仅保留在当前页面内存。发送时，模型供应商将收到组装后的上下文。</p>
          <div className="form-columns">
            <label className="form-label"><span>温度</span>
              <input type="number" min="0" max="2" step="any" value={config.temperature ?? ''} placeholder="模型默认"
                onChange={event => setConfig({ temperature: event.target.value ? event.target.valueAsNumber : undefined })} /></label>
            <label className="form-label"><span>最大输出 Token</span>
              <input type="number" min="1" step="1" value={config.maxTokens ?? ''} placeholder="模型默认"
                onChange={event => setConfig({ maxTokens: event.target.value ? event.target.valueAsNumber : undefined })} /></label>
          </div>
        </>}
      <label className="toggle-field"><input type="checkbox" checked={draft.showToolSteps}
        onChange={event => setDraft(current => ({ ...current, showToolSteps: event.target.checked }))} />显示消息工具记录</label>
      <footer className="dialog-actions"><button className="primary-button" type="submit">保存设置<ArrowRight size={16} /></button></footer>
    </form>
  </Dialog>
}
