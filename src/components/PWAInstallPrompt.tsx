'use client'

import { useEffect, useState } from 'react'
import Image from 'next/image'
import { AnimatePresence, motion } from 'framer-motion'
import { useTour } from '@/components/tour/TourProvider'

interface InstallPromptEvent extends Event {
  prompt: () => Promise<unknown>
  userChoice: Promise<unknown>
}

function isInstallPromptEvent(event: Event): event is InstallPromptEvent {
  return 'prompt' in event && typeof event.prompt === 'function' &&
    'userChoice' in event && event.userChoice instanceof Promise
}

export function PWAInstallPrompt() {
  const { isActive: isTourActive } = useTour()
  const [deferredPrompt, setDeferredPrompt] = useState<InstallPromptEvent | null>(null)
  const [showInstallPrompt, setShowInstallPrompt] = useState(false)
  const [isInstalling, setIsInstalling] = useState(false)
  const [installError, setInstallError] = useState(false)

  useEffect(() => {
    // Check if already installed
    if (globalThis.matchMedia('(display-mode: standalone)').matches) {
      return
    }

    // Listen for beforeinstallprompt event
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault()
      if (!isInstallPromptEvent(e)) {
        console.warn('Received an invalid install prompt event.')
        return
      }
      const dismissed = localStorage.getItem('pwa-install-dismissed')
      const sevenDays = 7 * 24 * 60 * 60 * 1000
      if (dismissed && Date.now() - Number(dismissed) < sevenDays) return
      setInstallError(false)
      setDeferredPrompt(e)
      setShowInstallPrompt(true)
    }

    globalThis.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt)

    return () => {
      globalThis.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
    }
  }, [])

  const handleInstallClick = async () => {
    if (!deferredPrompt || isInstalling) return
    setIsInstalling(true)
    setInstallError(false)
    try {
      await deferredPrompt.prompt()
      await deferredPrompt.userChoice
      setDeferredPrompt(null)
      setShowInstallPrompt(false)
    } catch (error) {
      console.error('Failed to open the install prompt:', error)
      setInstallError(true)
    } finally {
      setIsInstalling(false)
    }
  }

  const handleDismiss = () => {
    setShowInstallPrompt(false)
    setInstallError(false)
    // Remember dismissal for 7 days
    localStorage.setItem('pwa-install-dismissed', Date.now().toString())
  }

  return (
    <AnimatePresence>
      {showInstallPrompt && !isTourActive && (
        <motion.div
          className="fixed bottom-4 left-4 right-4 md:left-auto md:right-4 md:w-96 z-50"
          initial={{ opacity: 0, y: 24, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 16, scale: 0.98 }}
          transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
        >
          <div className="glass-surface bg-white/90 dark:bg-gray-800/90 backdrop-blur-xl rounded-xl shadow-2xl border border-gray-200/80 dark:border-gray-700/80 p-6">
            <div className="flex items-start gap-4">
              <div className="flex-shrink-0">
                <div className="w-12 h-12 rounded-xl overflow-hidden bg-white dark:bg-gray-900 flex items-center justify-center relative">
                  <Image
                    src="/logo/logo.png"
                    alt="LEARN ALGO Logo"
                    width={48}
                    height={48}
                    className="object-contain"
                  />
                </div>
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-1">
                  Install LEARN ALGO
                </h3>
                <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
                  Install our app for quick access and offline support
                </p>
                {installError && (
                  <p role="alert" className="mb-3 text-xs text-red-700 dark:text-red-300">
                    Could not start installation. Try again or use your browser menu.
                  </p>
                )}
                <div className="flex gap-3">
                  <button
                    onClick={handleInstallClick}
                    disabled={isInstalling}
                    className="flex-1 px-4 py-2 bg-gray-900 dark:bg-white text-white dark:text-gray-900 rounded-lg font-medium hover:bg-gray-800 dark:hover:bg-gray-100 transition active:scale-[0.97] disabled:opacity-50"
                  >
                    {isInstalling ? 'Opening…' : 'Install'}
                  </button>
                  <button
                    onClick={handleDismiss}
                    className="px-4 py-2 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition active:scale-[0.97]"
                  >
                    Not now
                  </button>
                </div>
              </div>
              <button
                onClick={handleDismiss}
                aria-label="Dismiss install prompt"
                className="flex-shrink-0 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
