import { Bot, ChevronLeft, ChevronRight, FileText, GitFork, Link2, Pencil, RotateCcw, UserRound } from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import rehypeHighlight from 'rehype-highlight'
import { branchLeaf, branchSiblings } from '../domain/graph-ops'
import type { BlobSnapshot, MicroNode, Proposal, StoreState } from '../domain/schema'
import { proposalSchema } from '../runtime/prompts'
import { modelNames } from './labels'

export function MarkdownBody({ content }: { content: string }) {
  return <div className="markdown"><Markdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex, rehypeHighlight]}
    components={{ a: props => <a {...props} target="_blank" rel="noreferrer" /> }}>{content}</Markdown></div>
}

function download(blob: BlobSnapshot) {
  const url = URL.createObjectURL(new Blob([blob.data], { type: blob.mimeType }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = blob.filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function Message({ data, node, busy, showTools, onEdit, onRetry, onSwitchBranch, onUseProposal, onReference }: {
  data: StoreState; node: MicroNode; busy: boolean; showTools: boolean
  onEdit: (node: MicroNode) => void; onRetry: (userId: string) => void; onSwitchBranch: (id: string) => void
  onUseProposal: (proposal: Proposal) => void; onReference: (snapshotId: string) => void
}) {
  const isUser = node.role === 'user'
  const siblings = branchSiblings(data, node)
  const branchIndex = siblings.findIndex(sibling => sibling.id === node.id)
  const parentFrozen = Object.values(data.snapshots).some(snapshot => snapshot.mainLeafId === node.parentMicroNodeId)
  const proposals = node.status === 'completed' ? node.steps.flatMap(step => {
    if (step.toolName !== 'propose_sub_events' || step.status !== 'success') return []
    const parsed = proposalSchema.safeParse(step.args)
    return parsed.success ? [{ id: step.stepId, proposal: parsed.data }] : []
  }) : []
  const Avatar = isUser ? UserRound : Bot
  return <article className={`message ${isUser ? 'user-message' : 'assistant-message'}`}>
    <div className="message-avatar"><Avatar size={17} /></div>
    <div className="message-main">
      <header className="message-header">
        <strong>{isUser ? '你' : modelNames[node.modelSnapshot?.provider ?? 'demo']}</strong>
        {node.modelSnapshot && <small title={[
          node.modelSnapshot.modelId,
          node.modelSnapshot.temperature !== undefined && `温度 ${node.modelSnapshot.temperature}`,
          node.modelSnapshot.maxTokens !== undefined && `最大输出 ${node.modelSnapshot.maxTokens}`,
        ].filter(Boolean).join(' · ')}>{node.modelSnapshot.modelId}</small>}
        {node.status === 'aborted' && <span className="message-state">已中断</span>}
        {node.status === 'error' && <span className="message-state error">生成失败</span>}
      </header>
      {node.refSnapshotIds.length > 0 && <div className="message-attachments">
        {node.refSnapshotIds.map(id => {
          const snapshot = data.snapshots[id]
          return <button key={id} className="chip" onClick={() => onReference(snapshot.id)}>
            <Link2 size={13} />{data.events[snapshot.eventId].title} · v{snapshot.version}
          </button>
        })}
      </div>}
      {!!node.reasoningContent && <details className="message-details"><summary>推理记录</summary><MarkdownBody content={node.reasoningContent} /></details>}
      {showTools && node.steps.length > 0 && <details className="message-details"><summary>工具记录 · {node.steps.length}</summary>
        <pre>{JSON.stringify(node.steps, null, 2)}</pre></details>}
      {node.content && <MarkdownBody content={node.content} />}
      {node.status === 'streaming' && <span className="streaming" role="status"><i /><i /><i />生成中</span>}
      {node.errorMessage && <p className="message-error">{node.errorMessage}</p>}
      {node.attachmentBlobIds.length > 0 && <div className="message-attachments">
        {node.attachmentBlobIds.map(id => <button key={id} className="chip" onClick={() => download(data.blobs[id])}>
          <FileText size={13} />{data.blobs[id].filename}</button>)}
      </div>}
      {proposals.map(({ id, proposal }) => <section className="proposal" key={id}>
        <div><strong><GitFork size={15} />模型待办草稿</strong><button className="text-button" disabled={busy} onClick={() => onUseProposal(proposal)}>审阅并添加</button></div>
        <ul>{proposal.subTasks.map((task, index) => <li key={index}>{task.title}</li>)}</ul>
        {proposal.synthesisTask && <p><Link2 size={13} />{proposal.synthesisTask.title}</p>}
      </section>)}
      <footer className="message-actions">
        {siblings.length > 1 && <div className="branch-switch" aria-label="消息分支切换">
          <button className="icon-button" aria-label="上一个消息分支" disabled={busy || branchIndex < 1}
            onClick={() => onSwitchBranch(branchLeaf(data, siblings[branchIndex - 1]).id)}><ChevronLeft size={15} /></button>
          <span>{branchIndex + 1} / {siblings.length}</span>
          <button className="icon-button" aria-label="下一个消息分支" disabled={busy || branchIndex >= siblings.length - 1}
            onClick={() => onSwitchBranch(branchLeaf(data, siblings[branchIndex + 1]).id)}><ChevronRight size={15} /></button>
        </div>}
        {isUser ? <button className="icon-button" title="编辑并分叉" aria-label="编辑并分叉" disabled={busy || parentFrozen} onClick={() => onEdit(node)}><Pencil size={14} /></button>
          : node.parentMicroNodeId && <button className="icon-button" title="重新生成并保留旧回复" aria-label="重新生成并保留旧回复"
            disabled={busy || parentFrozen} onClick={() => onRetry(node.parentMicroNodeId!)}><RotateCcw size={14} /></button>}
      </footer>
    </div>
  </article>
}
