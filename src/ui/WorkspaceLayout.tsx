import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'

const widthKey = 'branchlab-event-pane-width'
const minWidth = 270
const minChatWidth = 350
const dividerWidth = 10

function savedWidth() {
  const width = Number(localStorage.getItem(widthKey))
  return Number.isFinite(width) && width >= minWidth ? width : null
}

interface Drag {
  pointerId: number
  startX: number
  startWidth: number
  width: number
}

export function WorkspaceLayout({ children }: { children: [ReactNode, ReactNode] }) {
  const layout = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [layoutWidth, setLayoutWidth] = useState(0)
  const [preference, setPreference] = useState(savedWidth)
  const [preview, setPreview] = useState<number | null>(null)
  const maxWidth = Math.max(minWidth, layoutWidth - minChatWidth - dividerWidth)
  const clampWidth = (width: number) => Math.round(Math.min(maxWidth, Math.max(minWidth, width)))
  const defaultWidth = Math.min(520, Math.max(minWidth, layoutWidth * 0.34))
  const width = clampWidth(preview ?? preference ?? defaultWidth)

  useEffect(() => {
    const element = layout.current
    if (!element) return
    const observer = new ResizeObserver(() => setLayoutWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  function saveWidth(next: number | null) {
    setPreference(next)
    if (next === null) localStorage.removeItem(widthKey)
    else localStorage.setItem(widthKey, String(next))
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return
    const current = drag.current
    current.width = clampWidth(current.startWidth + current.startX - event.clientX)
    setPreview(current.width)
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return
    if (event.type === 'pointerup') move(event)
    const next = drag.current
    drag.current = null
    setPreview(null)
    if (next.width !== next.startWidth) saveWidth(next.width)
  }

  return <div ref={layout} className={`workspace-layout ${preview !== null ? 'resizing-panes' : ''}`}
    style={layoutWidth ? { '--event-pane-width': `${width}px` } as CSSProperties : undefined}>
    {children[0]}
    <div className="workspace-divider" role="separator" tabIndex={0} aria-label="调整事件树宽度"
      aria-orientation="vertical" aria-controls="event-tree-pane" aria-valuemin={minWidth}
      aria-valuemax={maxWidth} aria-valuenow={width} aria-valuetext={`${width} 像素`}
      title="拖动调整宽度，双击恢复默认"
      onPointerDown={event => {
        if (event.button !== 0 || drag.current) return
        event.preventDefault()
        event.currentTarget.focus()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width, width }
        setPreview(width)
      }}
      onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
      onDoubleClick={() => saveWidth(null)}
      onKeyDown={event => {
        const step = event.shiftKey ? 48 : 16
        const sizes: Record<string, number> = { ArrowLeft: width + step, ArrowRight: width - step, Home: minWidth, End: maxWidth }
        if (!Object.hasOwn(sizes, event.key)) return
        event.preventDefault()
        const next = clampWidth(sizes[event.key])
        if (next !== width) saveWidth(next)
      }}>
      <span aria-hidden="true" />
    </div>
    {children[1]}
  </div>
}
