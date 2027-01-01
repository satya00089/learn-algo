import { createSeededRandom } from '@/core/utils'
import { AUTOENCODER_PIXELS, createAutoencoderDataset, type AutoencoderSample } from './autoencoderDataset'
import { HANDWRITTEN_DIGIT_ROWS } from './handwrittenDigits'

export const CNN_DATASET_KINDS = ['shapes', 'digits'] as const
export type CNNDatasetKind = (typeof CNN_DATASET_KINDS)[number]

export const CNN_DATASET_LABELS: Record<CNNDatasetKind, string> = {
  shapes: 'Toy shapes',
  digits: 'Handwritten digits',
}

export const SHAPE_CLASSES = ['Vertical bar', 'Horizontal bar', 'Diagonal', 'Reverse diagonal', 'Cross', 'Box'] as const
export const DIGIT_CLASSES = Array.from({ length: 10 }, (_, digit) => `Digit ${digit}`)

export interface CNNDataset {
  kind: CNNDatasetKind
  classes: readonly string[]
  train: AutoencoderSample[]
  test: AutoencoderSample[]
}

export function classesForDataset(kind: CNNDatasetKind): readonly string[] {
  return kind === 'digits' ? DIGIT_CLASSES : SHAPE_CLASSES
}

function digitGroups(): Array<Array<Omit<AutoencoderSample, 'input' | 'split'>>> {
  const groups: Array<Array<Omit<AutoencoderSample, 'input' | 'split'>>> = DIGIT_CLASSES.map(() => [])
  HANDWRITTEN_DIGIT_ROWS.forEach((row, index) => {
    const digit = Number(row[0])
    const pixels = Array.from(row.slice(1), (character) => Number.parseInt(character, 17) / 16)
    if (!Number.isInteger(digit) || digit < 0 || digit > 9 || row.length !== AUTOENCODER_PIXELS + 1 ||
        pixels.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
      throw new Error('The handwritten digit data is malformed.')
    }
    const family = DIGIT_CLASSES[digit]
    groups[digit].push({ id: `digit-${digit}-${index}`, family, label: `${family} · scan ${groups[digit].length + 1}`, clean: pixels })
  })
  return groups
}

// Real 8x8 scans (all 1,797 from the source set): about a quarter of each digit is held out and never used for training.
function createDigitDataset(seed: number, noise: number): CNNDataset {
  if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) throw new Error('Seed must be an unsigned 32-bit integer.')
  if (!Number.isFinite(noise) || noise < 0 || noise > 0.5) throw new Error('Noise must be between 0 and 50%.')
  const random = createSeededRandom(seed)
  const trainPatterns: ReturnType<typeof digitGroups>[number] = []
  const testPatterns: ReturnType<typeof digitGroups>[number] = []
  for (const group of digitGroups()) {
    for (let i = group.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[group[i], group[j]] = [group[j], group[i]]
    }
    const testCount = Math.max(1, Math.floor(group.length / 4))
    trainPatterns.push(...group.slice(testCount))
    testPatterns.push(...group.slice(0, testCount))
  }
  const makeSamples = (patterns: typeof trainPatterns, split: 'train' | 'test'): AutoencoderSample[] =>
    patterns.map((item) => ({
      ...item,
      input: item.clean.map((pixel) => random() < noise ? 1 - pixel : pixel),
      split,
    }))
  return {
    kind: 'digits',
    classes: DIGIT_CLASSES,
    train: makeSamples(trainPatterns, 'train'),
    test: makeSamples(testPatterns, 'test'),
  }
}

export function createCNNDataset(kind: CNNDatasetKind, seed: number, noise: number): CNNDataset {
  if (kind === 'digits') return createDigitDataset(seed, noise)
  const shapes = createAutoencoderDataset(seed, noise)
  return { kind: 'shapes', classes: SHAPE_CLASSES, train: shapes.train, test: shapes.test }
}
