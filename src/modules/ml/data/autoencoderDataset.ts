import { createSeededRandom } from '@/core/utils'

export const AUTOENCODER_SIDE = 8
export const AUTOENCODER_PIXELS = AUTOENCODER_SIDE * AUTOENCODER_SIDE

export interface AutoencoderSample {
  id: string
  label: string
  family: string
  clean: number[]
  input: number[]
  split: 'train' | 'test'
}

export interface AutoencoderDataset {
  train: AutoencoderSample[]
  test: AutoencoderSample[]
}

type Pattern = Omit<AutoencoderSample, 'input' | 'split'>

export function createAutoencoderDataset(seed: number, noise: number): AutoencoderDataset {
  if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) {
    throw new Error('Seed must be an unsigned 32-bit integer.')
  }
  if (!Number.isFinite(noise) || noise < 0 || noise > 0.5) {
    throw new Error('Noise must be between 0 and 50%.')
  }

  const families: Array<{ id: string; label: string; active: (x: number, y: number) => boolean }> = [
    { id: 'vertical', label: 'Vertical bar', active: (x) => x === 3 || x === 4 },
    { id: 'horizontal', label: 'Horizontal bar', active: (_, y) => y === 3 || y === 4 },
    { id: 'diagonal', label: 'Diagonal', active: (x, y) => x - y === 0 || x - y === 1 },
    { id: 'reverse', label: 'Reverse diagonal', active: (x, y) => x + y === 7 || x + y === 8 },
    { id: 'cross', label: 'Cross', active: (x, y) => x === 3 || x === 4 || y === 3 || y === 4 },
    { id: 'box', label: 'Box', active: (x, y) =>
      x >= 1 && x <= 6 && y >= 1 && y <= 6 && (x === 1 || x === 6 || y === 1 || y === 6) },
  ]
  const groups: Pattern[][] = families.map((family, familyIndex) => {
    const base: number[] = Array.from({ length: AUTOENCODER_PIXELS }, (_, index) =>
      family.active(index % AUTOENCODER_SIDE, Math.floor(index / AUTOENCODER_SIDE)) ? 1 : 0)
    return Array.from({ length: 12 }, (_, variant) => {
      const clean = [...base]
      const pixel = (variant * 5 + familyIndex * 7) % AUTOENCODER_PIXELS
      clean[pixel] = 1 - clean[pixel]
      return {
        id: `${family.id}-${variant}`,
        family: family.label,
        label: `${family.label} ${variant + 1}`,
        clean,
      }
    })
  })

  const random = createSeededRandom(seed)
  const trainPatterns: Pattern[] = []
  const testPatterns: Pattern[] = []
  for (const group of groups) {
    for (let i = group.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[group[i], group[j]] = [group[j], group[i]]
    }
    const testCount = Math.max(1, Math.floor(group.length / 4))
    trainPatterns.push(...group.slice(testCount))
    testPatterns.push(...group.slice(0, testCount))
  }
  const makeSamples = (patterns: Pattern[], split: 'train' | 'test'): AutoencoderSample[] =>
    patterns.map((item) => ({
      ...item,
      input: item.clean.map((pixel) => random() < noise ? 1 - pixel : pixel),
      split,
    }))

  return { train: makeSamples(trainPatterns, 'train'), test: makeSamples(testPatterns, 'test') }
}
