import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { AUTOENCODER_SIDE } from '../data/autoencoderDataset'

export type PadTool = 'ink' | 'erase'

const SIDE = AUTOENCODER_SIDE
const HALO = 0.6

/** Soft round-ish brush: the pixel itself is full ink, its four neighbours get a light halo (like a real pen). */
export function paintPixel(pixels: number[], index: number, tool: PadTool): number[] {
  const next = [...pixels]
  const row = Math.floor(index / SIDE)
  const column = index % SIDE
  const neighbours = [[row - 1, column], [row + 1, column], [row, column - 1], [row, column + 1]]
    .filter(([y, x]) => y >= 0 && y < SIDE && x >= 0 && x < SIDE)
    .map(([y, x]) => y * SIDE + x)
  if (tool === 'ink') {
    next[index] = 1
    for (const neighbour of neighbours) next[neighbour] = Math.max(next[neighbour], HALO)
  } else {
    next[index] = 0
    for (const neighbour of neighbours) if (next[neighbour] <= HALO) next[neighbour] = 0
  }
  return next
}

function describeCell(value: number): string {
  if (value >= 0.5) return 'ink'
  return value > 0 ? 'faint ink' : 'empty'
}

interface PixelDrawPadProps {
  pixels: number[]
  onChange: (update: (previous: number[]) => number[]) => void
  tool: PadTool
  window?: { row: number; column: number; side: number }
}

/** Editable 8x8 canvas: mouse/touch/pen drag, plus arrow keys and Space/Enter for keyboard users. */
export function PixelDrawPad({ pixels, onChange, tool, window: selected }: Readonly<PixelDrawPadProps>) {
  const padRef = useRef<HTMLFieldSetElement>(null)
  const painting = useRef(false)
  const lastIndex = useRef(-1)
  const [cursor, setCursor] = useState(0)

  const cellAt = (event: PointerEvent<HTMLFieldSetElement>) => {
    const box = padRef.current?.getBoundingClientRect()
    if (!box || box.width === 0) return -1
    const column = Math.min(SIDE - 1, Math.max(0, Math.floor((event.clientX - box.left) / box.width * SIDE)))
    const row = Math.min(SIDE - 1, Math.max(0, Math.floor((event.clientY - box.top) / box.height * SIDE)))
    return row * SIDE + column
  }
  const paintAt = (index: number) => {
    if (index < 0 || index === lastIndex.current) return
    lastIndex.current = index
    setCursor(index)
    onChange((previous) => paintPixel(previous, index, tool))
  }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const row = Math.floor(index / SIDE)
    const column = index % SIDE
    const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    if (event.key in moves) {
      event.preventDefault()
      const [dy, dx] = moves[event.key]
      const next = Math.min(SIDE - 1, Math.max(0, row + dy)) * SIDE + Math.min(SIDE - 1, Math.max(0, column + dx))
      setCursor(next)
      padRef.current?.querySelector<HTMLButtonElement>(`[data-cell="${next}"]`)?.focus()
    } else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault()
      lastIndex.current = -1
      onChange((previous) => paintPixel(previous, index, tool))
    }
  }

  return (
    <fieldset aria-label="Drawing canvas, 8 by 8 pixels. Use arrow keys to move and Space to paint."
      data-testid="cnn-draw-pad" ref={padRef}
      onPointerDown={(event) => {
        if (event.button !== 0 && event.pointerType === 'mouse') return
        event.preventDefault()
        painting.current = true
        lastIndex.current = -1
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* the pointer may already be released */ }
        paintAt(cellAt(event))
      }}
      onPointerMove={(event) => { if (painting.current) paintAt(cellAt(event)) }}
      onPointerUp={() => { painting.current = false; lastIndex.current = -1 }}
      onPointerCancel={() => { painting.current = false; lastIndex.current = -1 }}
      className="relative m-0 aspect-square w-full min-w-0 touch-none select-none overflow-hidden rounded border border-gray-400 bg-gray-600 p-px dark:border-gray-500">
      <div className="relative grid h-full w-full grid-cols-8 gap-px">
        {pixels.map((value, index) => {
          const shade = Math.round(value * 255)
          return (
            <button key={index} type="button" data-cell={index} data-value={value} tabIndex={index === cursor ? 0 : -1}
              aria-label={`Row ${Math.floor(index / SIDE) + 1}, column ${index % SIDE + 1}, ${describeCell(value)}`}
              onFocus={() => setCursor(index)} onKeyDown={(event) => onKeyDown(event, index)}
              style={{ backgroundColor: `rgb(${shade}, ${shade}, ${shade})` }}
              className="cursor-crosshair focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-amber-400" />
          )
        })}
        {selected && <div aria-hidden="true" className="pointer-events-none absolute border-2 border-blue-500 transition-[left,top] duration-200 motion-reduce:transition-none"
          style={{
            left: `${selected.column / SIDE * 100}%`,
            top: `${selected.row / SIDE * 100}%`,
            width: `${selected.side / SIDE * 100}%`,
            height: `${selected.side / SIDE * 100}%`,
          }} />}
      </div>
    </fieldset>
  )
}
