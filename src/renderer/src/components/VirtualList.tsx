import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject
} from 'react'
import { cn } from '@renderer/lib/utils'

interface VirtualListProps {
  itemCount: number
  rowHeight: number
  scrollRef: RefObject<HTMLElement | null>
  renderRow: (index: number) => ReactNode
  onRangeChange?: (start: number, end: number) => void
  overscan?: number
  className?: string
  role?: string
  ariaLabel?: string
  testId?: string
  itemRole?: string
}

interface VisibleRange {
  start: number
  end: number
}

export default function VirtualList({
  itemCount,
  rowHeight,
  scrollRef,
  renderRow,
  onRangeChange,
  overscan = 6,
  className,
  role,
  ariaLabel,
  testId,
  itemRole
}: VirtualListProps): React.JSX.Element {
  const listRef = useRef<HTMLDivElement>(null)
  const lastReportedRef = useRef<VisibleRange | null>(null)
  const [range, setRange] = useState<VisibleRange>({ start: 0, end: 0 })

  const recalc = useCallback(() => {
    const scroller = scrollRef.current
    const list = listRef.current
    if (!scroller || !list) return

    const scrollerRect = scroller.getBoundingClientRect()
    const listRect = list.getBoundingClientRect()
    const listTop = listRect.top - scrollerRect.top + scroller.scrollTop
    const viewTop = scroller.scrollTop - listTop
    const viewBottom = viewTop + scroller.clientHeight
    const first = Math.floor(viewTop / rowHeight)
    const start = Math.min(itemCount, Math.max(0, first - overscan))
    const end = Math.min(itemCount, Math.max(start, Math.ceil(viewBottom / rowHeight) + overscan))

    setRange((previous) =>
      previous.start === start && previous.end === end ? previous : { start, end }
    )
  }, [itemCount, overscan, rowHeight, scrollRef])

  useLayoutEffect(() => {
    recalc()
  }, [recalc])

  useEffect(() => {
    recalc()
  })

  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return

    const handleScroll = (): void => recalc()
    scroller.addEventListener('scroll', handleScroll, { passive: true })
    const observer = new ResizeObserver(() => recalc())
    observer.observe(scroller)
    if (listRef.current) observer.observe(listRef.current)
    return () => {
      scroller.removeEventListener('scroll', handleScroll)
      observer.disconnect()
    }
  }, [recalc, scrollRef])

  useEffect(() => {
    lastReportedRef.current = null
  }, [onRangeChange])

  useEffect(() => {
    if (!onRangeChange) return
    const previous = lastReportedRef.current
    if (previous && previous.start === range.start && previous.end === range.end) return
    lastReportedRef.current = { start: range.start, end: range.end }
    onRangeChange(range.start, range.end)
  }, [onRangeChange, range.end, range.start])

  const rows: ReactNode[] = []
  for (let index = range.start; index < range.end; index += 1) {
    rows.push(
      <div
        key={index}
        role={itemRole}
        style={{
          position: 'absolute',
          top: index * rowHeight,
          left: 0,
          right: 0,
          height: rowHeight
        }}
      >
        {renderRow(index)}
      </div>
    )
  }

  return (
    <div
      ref={listRef}
      role={role}
      aria-label={ariaLabel}
      data-testid={testId}
      className={cn('relative', className)}
      style={{ height: itemCount * rowHeight }}
    >
      {rows}
    </div>
  )
}
