'use client'

import { useEffect, useState } from 'react'
import { FaCheck, FaShareAlt } from 'react-icons/fa'
import { Button } from './Button'

interface ShareButtonProps {
  readonly className?: string
  readonly size?: 'sm' | 'md' | 'lg'
  readonly variant?: 'primary' | 'secondary' | 'destructive' | 'outline' | 'ghost'
  readonly title?: string
}

export function ShareButton({
  className,
  size = 'sm',
  variant = 'outline',
  title = 'Copy share link',
}: ShareButtonProps) {
  const [status, setStatus] = useState<'copied' | 'error' | null>(null)

  useEffect(() => {
    if (!status) return

    const timer = setTimeout(() => setStatus(null), status === 'copied' ? 1800 : 5000)
    return () => clearTimeout(timer)
  }, [status])

  const handleClick = async () => {
    if (typeof window === 'undefined') return

    setStatus(null)
    try {
      await navigator.clipboard.writeText(window.location.href)
      setStatus('copied')
    } catch (error) {
      console.error('Failed to copy share link:', error)
      setStatus('error')
    }
  }

  return (
    <div className="relative inline-flex">
      <Button
        onClick={handleClick}
        variant={variant}
        size={size}
        className={className}
        title={status === 'copied' ? 'Link copied!' : title}
        aria-label={title}
      >
        {status === 'copied' ? <FaCheck size={12} /> : <FaShareAlt size={12} />}
      </Button>
      {status === 'error' && (
        <p role="alert" className="fixed inset-x-4 bottom-4 z-[60] rounded border border-red-300 bg-white p-2 text-xs text-red-700 shadow-lg dark:border-red-700 dark:bg-gray-800 dark:text-red-200 sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-full sm:mt-2 sm:w-56">
          Could not copy the link. Copy it from the address bar instead.
        </p>
      )}
    </div>
  )
}
