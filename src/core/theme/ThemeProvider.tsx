'use client'

import React, { createContext, useContext, useEffect, useState, useMemo, useCallback, useSyncExternalStore } from 'react'

type Theme = 'light' | 'dark'

interface ThemeContextType {
  theme: Theme
  toggleTheme: () => void
  setTheme: (theme: Theme) => void
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined)

const subscribeToTheme = () => () => {}
const getServerTheme = () => null
function getBrowserTheme(): Theme {
  const stored = localStorage.getItem('theme')
  if (stored === 'light' || stored === 'dark') return stored
  return globalThis.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const initialTheme = useSyncExternalStore(subscribeToTheme, getBrowserTheme, getServerTheme)
  const [selectedTheme, setSelectedTheme] = useState<Theme | null>(null)
  const theme = selectedTheme ?? initialTheme ?? 'light'

  // Apply theme to document, easing the color swap instead of snapping it
  useEffect(() => {
    if (initialTheme === null) return

    const root = document.documentElement
    const prefersReducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    if (prefersReducedMotion) {
      root.classList.toggle('dark', theme === 'dark')
      localStorage.setItem('theme', theme)
      return
    }

    root.classList.add('theme-transition')
    root.classList.toggle('dark', theme === 'dark')
    localStorage.setItem('theme', theme)

    const timeout = setTimeout(() => root.classList.remove('theme-transition'), 300)
    return () => clearTimeout(timeout)
  }, [theme, initialTheme])

  const toggleTheme = useCallback(() => {
    setSelectedTheme((prev) => ((prev ?? initialTheme ?? 'light') === 'light' ? 'dark' : 'light'))
  }, [initialTheme])

  const setThemeCallback = useCallback((newTheme: Theme) => {
    setSelectedTheme(newTheme)
  }, [])

  const value = useMemo(
    () => ({ theme, toggleTheme, setTheme: setThemeCallback }),
    [theme, toggleTheme, setThemeCallback]
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  const context = useContext(ThemeContext)
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider')
  }
  return context
}
