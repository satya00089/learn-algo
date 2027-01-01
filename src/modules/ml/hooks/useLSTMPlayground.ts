import { useMemo, useState } from 'react'
import {
  createBooleanCodec,
  createNumberCodec,
  useShareableQueryState,
  type QueryCodec,
} from '@/core/share/query-state'

export const LSTM_LEARNING_RATES = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5]
const learningRateCodec: QueryCodec<number> = {
  parse: (raw) => raw !== null && LSTM_LEARNING_RATES.includes(Number(raw)) ? Number(raw) : undefined,
  serialize: String,
}

export function useLSTMPlayground() {
  const [hiddenSize, setHiddenSize] = useState(8)
  const [learningRate, setLearningRate] = useState(0.25)
  const [seed, setSeed] = useState(12345)
  const [compare, setCompare] = useState(false)

  const isReady = useShareableQueryState(useMemo(() => [
    { key: 'units', value: hiddenSize, defaultValue: 8, setValue: setHiddenSize,
      codec: createNumberCodec({ min: 2, max: 12, step: 2 }) },
    { key: 'lr', value: learningRate, defaultValue: 0.25, setValue: setLearningRate,
      codec: learningRateCodec },
    { key: 'seed', value: seed, defaultValue: 12345, setValue: setSeed,
      codec: createNumberCodec({ min: 0, max: 4294967295, step: 1 }) },
    { key: 'compare', value: compare, defaultValue: false, setValue: setCompare,
      codec: createBooleanCodec() },
  ], [hiddenSize, learningRate, seed, compare]))

  return {
    isReady,
    hiddenSize, setHiddenSize,
    learningRate, setLearningRate,
    seed, setSeed,
    compare, setCompare,
  }
}
