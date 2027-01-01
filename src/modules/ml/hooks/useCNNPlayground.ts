import { useMemo, useState } from 'react'
import { createNumberCodec, createStringCodec, useShareableQueryState, type QueryCodec } from '@/core/share/query-state'
import { CNN_DATASET_KINDS, type CNNDatasetKind } from '../data/cnnDataset'
import type { CNNPadding } from '../engines/CNNEngine'

export const CNN_LEARNING_RATES = [0.01, 0.03, 0.1, 0.3, 1]
const rateCodec: QueryCodec<number> = {
  parse: (raw) => raw !== null && CNN_LEARNING_RATES.includes(Number(raw)) ? Number(raw) : undefined,
  serialize: String,
}

const paddingCodec: QueryCodec<CNNPadding> = {
  parse: (raw) => {
    if (raw === '0') return 0
    if (raw === '1') return 1
    return undefined
  },
  serialize: String,
}

const datasetCodec = createStringCodec({ allowedValues: CNN_DATASET_KINDS }) as QueryCodec<CNNDatasetKind>

export function useCNNPlayground() {
  const [datasetKind, setDatasetKind] = useState<CNNDatasetKind>('shapes')
  const [padding, setPadding] = useState<CNNPadding>(0)
  const [filters, setFilters] = useState(4)
  const [noisePercent, setNoisePercent] = useState(10)
  const [learningRate, setLearningRate] = useState(0.1)
  const [seed, setSeed] = useState(12345)
  const isReady = useShareableQueryState(useMemo(() => [
    { key: 'data', value: datasetKind, defaultValue: 'shapes' as CNNDatasetKind, setValue: setDatasetKind, codec: datasetCodec },
    { key: 'filters', value: filters, defaultValue: 4, setValue: setFilters,
      codec: createNumberCodec({ min: 1, max: 6, step: 1 }) },
    { key: 'noise', value: noisePercent, defaultValue: 10, setValue: setNoisePercent,
      codec: createNumberCodec({ min: 0, max: 30, step: 5 }) },
    { key: 'lr', value: learningRate, defaultValue: 0.1, setValue: setLearningRate, codec: rateCodec },
    { key: 'pad', value: padding, defaultValue: 0, setValue: setPadding, codec: paddingCodec },
    { key: 'seed', value: seed, defaultValue: 12345, setValue: setSeed,
      codec: createNumberCodec({ min: 0, max: 4294967295, step: 1 }) },
  ], [datasetKind, filters, noisePercent, learningRate, seed, padding]))
  return {
    isReady,
    padding, setPadding,
    datasetKind, setDatasetKind,
    filters, setFilters,
    noisePercent, setNoisePercent,
    learningRate, setLearningRate,
    seed, setSeed,
  }
}
