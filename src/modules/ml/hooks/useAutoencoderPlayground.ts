import { useMemo, useState } from 'react'
import { createNumberCodec, useShareableQueryState, type QueryCodec } from '@/core/share/query-state'

export const AUTOENCODER_RATES = [0.1, 0.25, 0.5, 1]
const rateCodec: QueryCodec<number> = {
  parse: (raw) => raw !== null && AUTOENCODER_RATES.includes(Number(raw)) ? Number(raw) : undefined,
  serialize: String,
}

export function useAutoencoderPlayground() {
  const [latentSize, setLatentSize] = useState(4)
  const [noisePercent, setNoisePercent] = useState(10)
  const [learningRate, setLearningRate] = useState(1)
  const [seed, setSeed] = useState(12345)
  const isReady = useShareableQueryState(useMemo(() => [
    { key: 'code', value: latentSize, defaultValue: 4, setValue: setLatentSize,
      codec: createNumberCodec({ min: 2, max: 6, step: 1 }) },
    { key: 'noise', value: noisePercent, defaultValue: 10, setValue: setNoisePercent,
      codec: createNumberCodec({ min: 0, max: 30, step: 5 }) },
    { key: 'lr', value: learningRate, defaultValue: 1, setValue: setLearningRate, codec: rateCodec },
    { key: 'seed', value: seed, defaultValue: 12345, setValue: setSeed,
      codec: createNumberCodec({ min: 0, max: 4294967295, step: 1 }) },
  ], [latentSize, noisePercent, learningRate, seed]))
  return {
    isReady,
    latentSize, setLatentSize,
    noisePercent, setNoisePercent,
    learningRate, setLearningRate,
    seed, setSeed,
  }
}
