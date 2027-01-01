import { FaPause, FaPlay } from 'react-icons/fa'
import { Tooltip } from '@/core/controls'

interface PlayPauseButtonProps {
  running: boolean
  disabled?: boolean
  onPlay: () => void
  onPause: () => void
  idleLabel?: string
  runningLabel?: string
}

/** Play while idle, pause while running. */
export function PlayPauseButton({
  running, disabled = false, onPlay, onPause, idleLabel = 'Play', runningLabel = 'Pause training',
}: Readonly<PlayPauseButtonProps>) {
  const label = running ? runningLabel : idleLabel
  return (
    <Tooltip text={label}>
      <button type="button" aria-label={label} onClick={running ? onPause : onPlay} disabled={disabled}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-blue-600 text-white hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-40">
        {running ? <FaPause size={12} /> : <FaPlay size={12} />}
      </button>
    </Tooltip>
  )
}
