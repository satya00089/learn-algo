import { memo } from 'react'
import { AUTOENCODER_SIDE } from '../data/autoencoderDataset'

interface ImagePixelGridProps {
  pixels: number[]
  label: string
  testId: string
  window?: { row: number; column: number; side: number }
}

export function ImagePixelGrid({ pixels, label, testId, window: selected }: Readonly<ImagePixelGridProps>) {
  const rows = Array.from({ length: AUTOENCODER_SIDE }, (_, row) =>
    pixels.slice(row * AUTOENCODER_SIDE, (row + 1) * AUTOENCODER_SIDE).map((value) => value >= 0.5 ? '1' : '0').join(''))
  const windowLabel = selected ? ` Selected window starts at row ${selected.row + 1}, column ${selected.column + 1}.` : ''
  return (
    <div role="img" aria-label={`${label}, 8 by 8. Rows, with 1 for bright and 0 for dark: ${rows.join(', ')}.${windowLabel}`}
      data-testid={testId}
      className="aspect-square w-full overflow-hidden rounded border border-gray-400 bg-gray-600 p-px dark:border-gray-500">
      <div className="relative grid h-full w-full grid-cols-8 gap-px">
        {pixels.map((value, index) => {
          const shade = Math.round(value * 255)
          return <span key={index} aria-hidden="true" style={{ backgroundColor: `rgb(${shade}, ${shade}, ${shade})` }} />
        })}
        {selected && <div aria-hidden="true" className="pointer-events-none absolute border-2 border-blue-500 transition-[left,top] duration-200 motion-reduce:transition-none"
          style={{
            left: `${selected.column / AUTOENCODER_SIDE * 100}%`,
            top: `${selected.row / AUTOENCODER_SIDE * 100}%`,
            width: `${selected.side / AUTOENCODER_SIDE * 100}%`,
            height: `${selected.side / AUTOENCODER_SIDE * 100}%`,
          }} />}
      </div>
    </div>
  )
}

/** Decorative miniature of an image; put it inside a labelled control. */
export const PixelThumbnail = memo(function PixelThumbnail({ pixels }: { pixels: number[] }) {
  return (
    <span aria-hidden="true" className="grid aspect-square w-full grid-cols-8 gap-0 overflow-hidden rounded-sm bg-black">
      {pixels.map((value, index) => {
        const shade = Math.round(value * 255)
        return <span key={index} style={{ backgroundColor: `rgb(${shade}, ${shade}, ${shade})` }} />
      })}
    </span>
  )
})
