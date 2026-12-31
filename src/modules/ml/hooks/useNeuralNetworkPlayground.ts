import { useMemo, useState } from 'react'
import {
  createBooleanCodec,
  createNumberCodec,
  useShareableQueryState,
  type QueryCodec,
} from '@/core/share/query-state'
import {
  NEURAL_NETWORK_FEATURES,
  type ActivationFunction,
  type NeuralNetworkFeature,
  type NeuralNetworkProblem,
  type RegularizationType,
} from '../engines/NeuralNetworkEngine'
import type { NeuralNetworkDatasetType } from '../algorithms/neuralNetworkDatasets'

export const LEARNING_RATE_PRESETS = [0.00001, 0.0001, 0.001, 0.003, 0.01, 0.03, 0.1, 0.3, 1, 3, 10]
export const REG_RATE_PRESETS = [0, 0.001, 0.003, 0.01, 0.03, 0.1, 0.3, 1, 3, 10]

const DEFAULT_LAYERS = [4, 2]
const DEFAULT_FEATURES: NeuralNetworkFeature[] = ['x', 'y']

function numberPresetCodec(values: number[]): QueryCodec<number> {
  return {
    parse: (raw) => {
      if (raw === null || raw.trim() === '') return undefined
      const value = Number(raw)
      return values.includes(value) ? value : undefined
    },
    serialize: String,
  }
}

function choiceCodec<T extends string>(values: readonly T[]): QueryCodec<T> {
  return {
    parse: (raw) => values.find((value) => value === raw),
    serialize: (value) => value,
  }
}

const layersCodec: QueryCodec<number[]> = {
  parse: (raw) => {
    if (raw === null) return undefined
    if (raw === '' || raw === 'none') return []
    const values = raw.split('-').map(Number)
    return values.length <= 6 && values.every((value) => Number.isInteger(value) && value >= 1 && value <= 8)
      ? values
      : undefined
  },
  serialize: (layers) => layers.length ? layers.join('-') : 'none',
}

const featuresCodec: QueryCodec<NeuralNetworkFeature[]> = {
  parse: (raw) => {
    if (!raw) return undefined
    const values = raw.split(',')
    if (values.some((value) => !NEURAL_NETWORK_FEATURES.some((feature) => feature.id === value))) {
      return undefined
    }
    return NEURAL_NETWORK_FEATURES.filter((feature) => values.includes(feature.id)).map((feature) => feature.id)
  },
  serialize: (features) => features.join(','),
}

export function useNeuralNetworkPlayground() {
  const [problem, setProblem] = useState<NeuralNetworkProblem>('classification')
  const [dataset, setDataset] = useState<NeuralNetworkDatasetType>('circle')
  const [noise, setNoise] = useState(0.1)
  const [seed, setSeed] = useState(12345)
  const [batchSize, setBatchSize] = useState(10)
  const [learningRate, setLearningRate] = useState(0.03)
  const [activation, setActivation] = useState<ActivationFunction>('tanh')
  const [regularization, setRegularization] = useState<RegularizationType>('none')
  const [regularizationRate, setRegularizationRate] = useState(0)
  const [hiddenLayers, setHiddenLayers] = useState<number[]>(DEFAULT_LAYERS)
  const [features, setFeatures] = useState<NeuralNetworkFeature[]>(DEFAULT_FEATURES)
  const [testRatio, setTestRatio] = useState(0.5)
  const [showTestData, setShowTestData] = useState(true)
  const [discretize, setDiscretize] = useState(false)

  const isReady = useShareableQueryState(
    useMemo(() => [
      {
        key: 'problem', value: problem, defaultValue: 'classification',
        setValue: setProblem,
        codec: choiceCodec<NeuralNetworkProblem>(['classification', 'regression']),
      },
      {
        key: 'dataset', value: dataset, defaultValue: 'circle',
        setValue: setDataset,
        codec: choiceCodec<NeuralNetworkDatasetType>(['circle', 'xor', 'gaussian', 'spiral', 'plane', 'multi-gaussian']),
      },
      { key: 'noise', value: noise, defaultValue: 0.1, setValue: setNoise, codec: createNumberCodec({ min: 0, max: 0.5, step: 0.05 }) },
      { key: 'seed', value: seed, defaultValue: 12345, setValue: setSeed, codec: createNumberCodec({ min: 0, max: 4294967295, step: 1 }) },
      { key: 'batch', value: batchSize, defaultValue: 10, setValue: setBatchSize, codec: createNumberCodec({ min: 1, max: 200, step: 1 }) },
      { key: 'lr', value: learningRate, defaultValue: 0.03, setValue: setLearningRate, codec: numberPresetCodec(LEARNING_RATE_PRESETS) },
      {
        key: 'activation', value: activation, defaultValue: 'tanh',
        setValue: setActivation,
        codec: choiceCodec<ActivationFunction>(['relu', 'tanh', 'sigmoid', 'linear']),
      },
      {
        key: 'reg', value: regularization, defaultValue: 'none',
        setValue: setRegularization,
        codec: choiceCodec<RegularizationType>(['none', 'l1', 'l2']),
      },
      { key: 'regRate', value: regularizationRate, defaultValue: 0, setValue: setRegularizationRate, codec: numberPresetCodec(REG_RATE_PRESETS) },
      { key: 'layers', value: hiddenLayers, defaultValue: DEFAULT_LAYERS, setValue: setHiddenLayers, codec: layersCodec },
      { key: 'features', value: features, defaultValue: DEFAULT_FEATURES, setValue: setFeatures, codec: featuresCodec },
      { key: 'testRatio', value: testRatio, defaultValue: 0.5, setValue: setTestRatio, codec: createNumberCodec({ min: 0.1, max: 0.9, step: 0.1 }) },
      { key: 'showTest', value: showTestData, defaultValue: true, setValue: setShowTestData, codec: createBooleanCodec() },
      { key: 'discretize', value: discretize, defaultValue: false, setValue: setDiscretize, codec: createBooleanCodec() },
    ], [problem, dataset, noise, seed, batchSize, learningRate, activation, regularization,
      regularizationRate, hiddenLayers, features, testRatio, showTestData, discretize])
  )

  return {
    isReady, problem, setProblem, dataset, setDataset, noise, setNoise, seed, setSeed,
    batchSize, setBatchSize, learningRate, setLearningRate, activation, setActivation,
    regularization, setRegularization, regularizationRate, setRegularizationRate,
    hiddenLayers, setHiddenLayers, features, setFeatures, testRatio, setTestRatio,
    showTestData, setShowTestData, discretize, setDiscretize,
  }
}
