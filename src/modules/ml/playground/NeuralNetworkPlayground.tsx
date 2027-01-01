'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { FaFastForward, FaMinus, FaPause, FaPlay, FaPlus, FaRedo, FaStepForward } from 'react-icons/fa'
import { useCanvas } from '@/core/canvas'
import { ShareButton, Tooltip } from '@/core/controls'
import { PlaygroundHeader } from '@/components/PlaygroundHeader'
import { RelatedAlgorithms } from '@/components/RelatedAlgorithms'
import { TheoryModal } from '@/components/TheoryModal'
import { generateNeuralNetworkDataset, splitTrainTest, type NeuralNetworkDatasetType } from '../algorithms/neuralNetworkDatasets'
import {
  NEURAL_NETWORK_FEATURES,
  NeuralNetworkEngine,
  type ActivationFunction,
  type NeuralNetworkFeature,
  type NeuralNetworkProblem,
  type NeuralNetworkStopReason,
  type NeuralNetworkState,
  type RegularizationType,
} from '../engines/NeuralNetworkEngine'
import { LEARNING_RATE_PRESETS, REG_RATE_PRESETS, useNeuralNetworkPlayground } from '../hooks/useNeuralNetworkPlayground'
import type { DataPoint } from '../types'
import { divergingColor, type NeuronTileGrid } from '../visualizers/neuralNetworkVisualizer'
import type { NeuralNetworkWorkerRequest, NeuralNetworkWorkerResponse } from '../workers/neuralNetworkRunWorker'

const CLASSIFICATION_DATASETS: NeuralNetworkDatasetType[] = ['circle', 'xor', 'gaussian', 'spiral']
const REGRESSION_DATASETS: NeuralNetworkDatasetType[] = ['plane', 'multi-gaussian']
const DATASET_LABELS: Record<NeuralNetworkDatasetType, string> = {
  circle: 'Circle', xor: 'XOR', gaussian: 'Gaussian', spiral: 'Spiral',
  plane: 'Plane', 'multi-gaussian': 'Multi Gaussian',
}
const OUTPUT_SIZE = 360
const OUTPUT_RESOLUTION = 48
const TILE_RESOLUTION = 10
const DOMAIN = 6
const MAX_EPOCHS = 3000
const OUTPUT_CONFIG = {
  width: OUTPUT_SIZE, height: OUTPUT_SIZE,
  padding: { top: 0, right: 0, bottom: 0, left: 0 },
}
const cardClass = 'rounded-lg border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800'
const fieldClass = 'rounded border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900 [color-scheme:light] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 dark:[color-scheme:dark] [@media(pointer:coarse)]:min-h-11'
const selectClass = `${fieldClass} cursor-pointer`
const rangeClass = 'themed-range nn-range mt-1 h-2 w-full cursor-pointer rounded-lg bg-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-gray-700 dark:focus-visible:ring-offset-gray-800'
const checkboxClass = 'h-4 w-4 shrink-0 cursor-pointer rounded accent-blue-600 [color-scheme:light] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 dark:[color-scheme:dark] dark:focus-visible:ring-offset-gray-800'
const scrollbarClass = '[scrollbar-width:thin] [scrollbar-color:#9ca3af_#e5e7eb] dark:[scrollbar-color:#4b5563_#1f2937] [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-gray-200 dark:[&::-webkit-scrollbar-track]:bg-gray-800 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-gray-400 dark:[&::-webkit-scrollbar-thumb]:bg-gray-600 [&::-webkit-scrollbar-thumb]:hover:bg-gray-500 dark:[&::-webkit-scrollbar-thumb]:hover:bg-gray-500'
const smallButtonClass = 'inline-flex h-7 w-7 items-center justify-center rounded border border-gray-300 text-gray-700 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700'

type NeuronSelection = { layer: number; neuron: number }
type ParameterSelection = { layer: number; neuron: number; input: number | null }
type PointSelection = { split: 'train' | 'test'; index: number }

/** Canvas color for a dataset point: a value, or orange for class 0 and blue for class 1. */
function datasetPointColor(type: NeuralNetworkDatasetType, value: number): string {
  if (isRegressionDataset(type)) return divergingColor(value, 1)
  return value === 1 ? '#0877bd' : '#f59322'
}

function pointFill(problem: NeuralNetworkProblem, label: number): string {
  if (problem === 'classification') return label === 1 ? '#0877bd' : '#f59322'
  return divergingColor(label, 1)
}

function pointStroke(selected: boolean, split: 'train' | 'test'): string {
  if (selected) return '#facc15'
  return split === 'test' ? '#111827' : '#ffffff'
}

function pointLineWidth(selected: boolean, split: 'train' | 'test'): number {
  if (selected) return 3
  return split === 'test' ? 1.5 : 1
}

function layerTitle(col: number, layerCount: number): string {
  if (col === 0) return 'Inputs'
  return col === layerCount - 1 ? 'Prediction' : `Hidden ${col}`
}

function inspectLabel(col: number, lastColumn: number, neuron: number): string {
  const unit = col === lastColumn ? 'output' : `hidden layer ${col}`
  return `Inspect ${unit} neuron ${neuron + 1}`
}

function stopMessageFor(reason: NeuralNetworkStopReason | undefined): string | null {
  if (reason === 'limit') return `Stopped at the ${MAX_EPOCHS}-epoch limit.`
  if (reason === 'converged') return 'Stopped: the loss change is below the threshold.'
  return null
}

function trainingStatusLabel(busy: boolean, stopReason: NeuralNetworkStopReason | undefined, epoch: number | undefined): string {
  if (busy) return 'Training'
  if (stopReason) return 'Stopped'
  return epoch ? 'Paused' : 'Untrained'
}

const NN_PANEL_LABELS: Record<'data' | 'network' | 'output', string> = { data: 'Data', network: 'Network', output: 'Output' }

function mapNote(showNeuronMap: boolean, problem: NeuralNetworkProblem) {
  if (showNeuronMap) {
    return <p className="text-xs text-gray-600 dark:text-gray-300">Selected neuron activation, scaled to its own range. Point colors show their targets.</p>
  }
  if (problem === 'classification') {
    return (
      <p className="text-xs text-gray-600 dark:text-gray-300"><span className="text-orange-500">●</span> Class 0 (circle) &nbsp; <span className="text-blue-600 dark:text-blue-400">■</span> Class 1 (square). Background shows predicted probability.</p>
    )
  }
  return <p className="text-xs text-gray-600 dark:text-gray-300">Orange is negative and blue is positive. Background shows the predicted value; points show targets.</p>
}

function isRegressionDataset(dataset: NeuralNetworkDatasetType) {
  return REGRESSION_DATASETS.includes(dataset)
}

function outputColor(value: number, problem: NeuralNetworkProblem, discretize: boolean) {
  const signed = problem === 'classification' ? value * 2 - 1 : value
  const discreteValue = signed >= 0 ? 1 : -1
  return divergingColor(discretize && problem === 'classification' ? discreteValue : signed, 1)
}

function DatasetThumb({ type, active, disabled, onClick }: Readonly<{
  type: NeuralNetworkDatasetType
  active: boolean
  disabled: boolean
  onClick: () => void
}>) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.fillStyle = '#f9fafb'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    const points = generateNeuralNetworkDataset(type, { numPoints: 80, noise: 0.05, seed: 99 })
    for (const point of points) {
      const value = point.label ?? 0
      ctx.fillStyle = datasetPointColor(type, value)
      ctx.beginPath()
      ctx.arc(((point.x + DOMAIN) / (2 * DOMAIN)) * canvas.width, ((DOMAIN - point.y) / (2 * DOMAIN)) * canvas.height, 1.8, 0, Math.PI * 2)
      ctx.fill()
    }
  }, [type])

  return (
    <button
      type="button"
      aria-label={`${DATASET_LABELS[type]} dataset`}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`min-w-0 rounded-md p-0.5 text-center text-[10px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50 ${
        active ? 'bg-blue-50 text-blue-700 ring-2 ring-blue-500 dark:bg-blue-950 dark:text-blue-200' : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700'
      }`}
    >
      <canvas ref={ref} width={60} height={60} role="presentation" className="mx-auto aspect-square w-full max-w-12 rounded border border-gray-200" />
      <span className="mt-1 block truncate">{DATASET_LABELS[type]}</span>
    </button>
  )
}

function NeuronTile({ grid, size = 32 }: Readonly<{ grid?: NeuronTileGrid; size?: number 
}>) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !grid?.length) return
    const max = Math.max(1e-6, ...grid.flat().map(Math.abs))
    const cell = canvas.width / grid.length
    grid.forEach((column, x) => column.forEach((value, y) => {
      ctx.fillStyle = divergingColor(value, max)
      ctx.fillRect(x * cell, y * cell, cell + 0.5, cell + 0.5)
    }))
  }, [grid])
  return <canvas ref={ref} width={size} height={size} role="presentation" className="block rounded-sm" style={{ width: size, height: size }} />
}

function NetworkDiagram({ layers, tiles, features, selected, parameter, onSelectNeuron, onSelectWeight }: Readonly<{
  layers: NeuralNetworkState['layers']
  tiles: NeuronTileGrid[][]
  features: NeuralNetworkFeature[]
  selected: NeuronSelection
  parameter: ParameterSelection
  onSelectNeuron: (selection: NeuronSelection) => void
  onSelectWeight: (selection: ParameterSelection) => void
}>) {
  const width = Math.max(620, (layers.length - 1) * 150 + 145)
  const height = Math.max(190, (Math.max(...layers.map((layer) => layer.neuronCount)) - 1) * 40 + 70)
  const positions = layers.map((layer, col) =>
    Array.from({ length: layer.neuronCount }, (_, row) => ({
      x: 90 + col * (width - 145) / Math.max(1, layers.length - 1),
      y: 45 + (layer.neuronCount === 1 ? (height - 70) / 2 : row * (height - 70) / (layer.neuronCount - 1)),
    }))
  )
  const maxWeight = Math.max(1e-6, ...layers.flatMap((layer) => layer.weights.flat().map(Math.abs)))

  return (
    <section aria-label="Network diagram, scroll horizontally for more layers"
      className={`overflow-x-auto rounded-md border border-gray-200 bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 dark:border-gray-700 dark:bg-gray-900/50 ${scrollbarClass}`} data-tour="playground-visualization">
      <div className="relative mx-auto" style={{ width, minHeight: height, height: 'clamp(190px, calc(45dvh - 155px), 260px)' }}>
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-label="Network connections">
          {layers.slice(1).flatMap((layer, offset) => {
            const col = offset + 1
            return layer.weights.flatMap((row, neuron) => row.map((weight, input) => {
              const from = positions[col - 1][input]
              const to = positions[col][neuron]
              const active = parameter.layer === col && parameter.neuron === neuron && parameter.input === input
              const select = () => onSelectWeight({ layer: col, neuron, input })
              return (
                <g
                  key={`${col}-${neuron}-${input}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Inspect weight ${weight.toFixed(3)}, input ${input + 1} to layer ${col} neuron ${neuron + 1}`}
                  onClick={select}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      select()
                    }
                  }}
                  className="cursor-pointer"
                >
                  <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="transparent" strokeWidth={14} vectorEffect="non-scaling-stroke" />
                  <line x1={from.x} y1={from.y} x2={to.x} y2={to.y}
                    stroke={divergingColor(weight, maxWeight)} strokeWidth={active ? 4 : 0.8 + 3 * Math.abs(weight) / maxWeight} vectorEffect="non-scaling-stroke" />
                </g>
              )
            }))
          })}
        </svg>
        {layers.map((_, col) => (
          <div key={col}>
            <span className="absolute -translate-x-1/2 whitespace-nowrap text-xs font-semibold text-gray-600 dark:text-gray-300"
              style={{ left: positions[col][0].x, top: 10 }}>
              {layerTitle(col, layers.length)}
            </span>
            {positions[col].map((position, neuron) => {
              const active = selected.layer === col && selected.neuron === neuron
              const node = <NeuronTile grid={tiles[col]?.[neuron]} />
              return (
                <div key={neuron} className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: position.x, top: `${position.y / height * 100}%` }}>
                  {col === 0 ? (
                    <>
                      <span className="absolute right-full top-1/2 mr-2 -translate-y-1/2 whitespace-nowrap text-xs text-gray-700 dark:text-gray-200">
                        {NEURAL_NETWORK_FEATURES.find((feature) => feature.id === features[neuron])?.label}
                      </span>
                      <span className="block rounded border border-gray-400">{node}</span>
                    </>
                  ) : (
                    <button type="button" aria-label={inspectLabel(col, layers.length - 1, neuron)}
                      aria-pressed={active} onClick={() => onSelectNeuron({ layer: col, neuron })}
                      className={`block rounded border-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${active ? 'border-blue-500 ring-2 ring-blue-300' : 'border-gray-400 dark:border-gray-500'}`}>
                      {node}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </section>
  )
}

function LossChart({ state }: Readonly<{ state: NeuralNetworkState 
}>) {
  const count = state.lossHistory.length
  const sampleCount = Math.min(count, 160)
  const indices = Array.from({ length: sampleCount }, (_, index) =>
    sampleCount === 1 ? 0 : Math.round(index * (count - 1) / (sampleCount - 1))
  )
  const max = Math.max(0.01, ...state.lossHistory.filter(Number.isFinite), ...state.testLossHistory.filter((value): value is number => value !== null && Number.isFinite(value)))
  const path = (values: Array<number | null>) => indices
    .filter((index) => values[index] !== null && Number.isFinite(values[index]))
    .map((index) => `${30 + (count > 1 ? index / (count - 1) : 0) * 260},${110 - (values[index] ?? 0) / max * 95}`)
    .join(' ')

  return (
    <div className="min-w-0" data-tour="playground-insights">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Loss over epochs</h3>
        <span className="text-xs text-gray-500 dark:text-gray-400"><span className="text-blue-600 dark:text-blue-400">━</span> Train <span className="ml-2 text-orange-500">╌</span> Test</span>
      </div>
      <svg viewBox="0 0 300 135" role="img" aria-label={`Training loss ${state.loss.toFixed(3)}, test loss ${state.testLoss?.toFixed(3) ?? 'unavailable'} at epoch ${state.epoch}`} className="mt-1 h-20 w-full [@media(min-height:850px)]:h-32">
        <path d="M30 10 V110 H290 M30 60 H290" fill="none" stroke="#9ca3af" strokeWidth="0.7" />
        <polyline points={path(state.lossHistory)} fill="none" stroke="#2685df" strokeWidth="2" />
        <polyline points={path(state.testLossHistory)} fill="none" stroke="#f59322" strokeWidth="2" strokeDasharray="4 2" />
        <text x="1" y="15" fontSize="10" fill="#9ca3af">{max.toFixed(2)}</text>
        <text x="15" y="112" fontSize="10" fill="#9ca3af">0</text>
        <text x="29" y="128" fontSize="10" fill="#9ca3af">0</text>
        <text x="288" y="128" fontSize="10" textAnchor="end" fill="#9ca3af">{state.epoch} epochs</text>
      </svg>
      <p className="text-xs text-gray-500 dark:text-gray-400">Compare train and test loss to spot overfitting.</p>
    </div>
  )
}

function ParameterEditor({ value, label, disabled, onSave }: Readonly<{
  value: number
  label: string
  disabled: boolean
  onSave: (value: number) => void
}>) {
  const [draft, setDraft] = useState(String(value))
  const [error, setError] = useState('')
  const [previousValue, setPreviousValue] = useState(value)
  if (!disabled && value !== previousValue) {
    setPreviousValue(value)
    setDraft(String(value))
    setError('')
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const number = Number(draft)
    if (draft.trim() === '' || !Number.isFinite(number)) {
      setError('Enter a finite number.')
      return
    }
    try {
      onSave(number)
      setError('')
    } catch (error_) {
      setError(error_ instanceof Error ? error_.message : 'Could not update the parameter.')
    }
  }
  return (
    <form onSubmit={submit} className="mt-1">
      <label htmlFor="nn-parameter" className="block text-xs font-medium text-gray-600 dark:text-gray-300">{label}</label>
      <div className="mt-1 flex gap-1">
        <input id="nn-parameter" type="number" step="any" value={disabled ? String(value) : draft} disabled={disabled}
          aria-invalid={error ? true : undefined} aria-describedby={error ? 'nn-parameter-error' : undefined}
          onChange={(event) => { setDraft(event.target.value); if (error) setError('') }} className={`${fieldClass} min-w-0 flex-1`} />
        <button type="submit" disabled={disabled} className="rounded bg-blue-600 px-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 [@media(pointer:coarse)]:min-h-11">Apply</button>
      </div>
      {error && <p id="nn-parameter-error" role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
    </form>
  )
}

function NeuronInspector({ state, tiles, selection, parameter, features, pointActivations, disabled, onSelectParameter, onSave }: Readonly<{
  state: NeuralNetworkState
  tiles: NeuronTileGrid[][]
  selection: NeuronSelection
  parameter: ParameterSelection
  features: NeuralNetworkFeature[]
  pointActivations: number[][] | null
  disabled: boolean
  onSelectParameter: (parameter: ParameterSelection) => void
  onSave: (value: number) => void
}>) {
  const layer = state.layers[selection.layer]
  const weights = layer.weights[selection.neuron]
  const isOutput = selection.layer === state.layers.length - 1
  const names = selection.layer === 1
    ? features.map((id) => NEURAL_NETWORK_FEATURES.find((feature) => feature.id === id)?.label ?? id)
    : weights.map((_, index) => `Neuron ${index + 1}`)
  const selectedValue = parameter.input === null ? layer.biases[selection.neuron] : weights[parameter.input]
  return (
    <div className="min-w-0">
      <h3 className="text-sm font-semibold">Selected neuron</h3>
      <div className="mt-1 flex items-center gap-3">
        <NeuronTile grid={tiles[selection.layer]?.[selection.neuron]} size={40} />
        <div className="text-xs text-gray-600 dark:text-gray-300">
          <p className="font-semibold text-gray-900 dark:text-white">{isOutput ? 'Output' : `Hidden layer ${selection.layer}`} · Neuron {selection.neuron + 1}</p>
          <p className="mt-1">Activation: {layer.activation}</p>
          {pointActivations && <p className="mt-1">Selected point: {pointActivations[selection.layer][selection.neuron].toFixed(3)}</p>}
        </div>
      </div>
      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Tile colors show relative neuron output.</p>
      <div className="mt-1 flex flex-wrap gap-1">
        <button type="button" aria-pressed={parameter.input === null} onClick={() => onSelectParameter({ ...selection, input: null })}
          className={`rounded border px-2 py-1 text-xs ${parameter.input === null ? 'border-blue-500 text-blue-600 dark:text-blue-300' : 'border-gray-300 dark:border-gray-600'}`}>Bias</button>
        {weights.map((weight, index) => (
          <button key={index} type="button" aria-pressed={parameter.input === index}
            onClick={() => onSelectParameter({ ...selection, input: index })}
            className={`rounded border px-2 py-1 text-xs ${parameter.input === index ? 'border-blue-500 text-blue-600 dark:text-blue-300' : 'border-gray-300 dark:border-gray-600'}`}>
            {names[index]}: {weight.toFixed(2)}
          </button>
        ))}
      </div>
      <ParameterEditor key={`${parameter.layer}-${parameter.neuron}-${parameter.input}`} value={selectedValue} label={parameter.input === null ? 'Bias' : `Weight from ${names[parameter.input]}`}
        disabled={disabled} onSave={onSave} />
      {disabled && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Pause training to edit weights or bias.</p>}
    </div>
  )
}

function OutputPlot({ engine, state, problem, trainPoints, testPoints, showTestData, discretize, selectedPoint, selectedNeuron, showNeuronMap, onSelectPoint }: Readonly<{
  engine: NeuralNetworkEngine
  state: NeuralNetworkState
  problem: NeuralNetworkProblem
  trainPoints: DataPoint[]
  testPoints: DataPoint[]
  showTestData: boolean
  discretize: boolean
  selectedPoint: PointSelection | null
  selectedNeuron: NeuronSelection
  showNeuronMap: boolean
  onSelectPoint: (selection: PointSelection | null) => void
}>) {
  const coords = (point: DataPoint) => ({
    x: (point.x + DOMAIN) / (2 * DOMAIN) * OUTPUT_SIZE,
    y: (DOMAIN - point.y) / (2 * DOMAIN) * OUTPUT_SIZE,
  })
  const draw = useCallback((ctx: CanvasRenderingContext2D) => {
    if (!state.layers.length) return
    const cell = OUTPUT_SIZE / OUTPUT_RESOLUTION
    const values: number[][] = []
    let maxActivation = 1e-6
    for (let x = 0; x < OUTPUT_RESOLUTION; x++) {
      values[x] = []
      for (let y = 0; y < OUTPUT_RESOLUTION; y++) {
        const px = -DOMAIN + (x + 0.5) / OUTPUT_RESOLUTION * 2 * DOMAIN
        const py = DOMAIN - (y + 0.5) / OUTPUT_RESOLUTION * 2 * DOMAIN
        const value = showNeuronMap
          ? engine.getActivationsAt(px, py)[selectedNeuron.layer][selectedNeuron.neuron]
          : engine.getOutputAt(px, py)
        values[x][y] = value
        maxActivation = Math.max(maxActivation, Math.abs(value))
      }
    }
    for (let x = 0; x < OUTPUT_RESOLUTION; x++) {
      for (let y = 0; y < OUTPUT_RESOLUTION; y++) {
        ctx.fillStyle = showNeuronMap ? divergingColor(values[x][y], maxActivation) : outputColor(values[x][y], problem, discretize)
        ctx.fillRect(x * cell, y * cell, cell + 0.5, cell + 0.5)
      }
    }
    const drawPoints = (points: DataPoint[], split: 'train' | 'test') => points.forEach((point, index) => {
      const { x, y } = coords(point)
      const label = point.label ?? 0
      const selected = selectedPoint?.split === split && selectedPoint.index === index
      ctx.fillStyle = pointFill(problem, label)
      ctx.strokeStyle = pointStroke(selected, split)
      ctx.lineWidth = pointLineWidth(selected, split)
      ctx.beginPath()
      if (problem === 'classification' && label === 1) ctx.rect(x - 3, y - 3, 6, 6)
      else ctx.arc(x, y, 3.2, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    })
    drawPoints(trainPoints, 'train')
    if (showTestData) drawPoints(testPoints, 'test')
  }, [engine, state, problem, discretize, trainPoints, testPoints, showTestData, selectedPoint, selectedNeuron, showNeuronMap])
  const { canvasRef } = useCanvas({ config: OUTPUT_CONFIG, draw })

  const selectPoint = (event: MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const x = (event.clientX - rect.left) / rect.width * OUTPUT_SIZE
    const y = (event.clientY - rect.top) / rect.height * OUTPUT_SIZE
    let bestDistance = 10 * OUTPUT_SIZE / rect.width
    let best: PointSelection | null = null
    const check = (points: DataPoint[], split: 'train' | 'test') => points.forEach((point, index) => {
      const position = coords(point)
      const distance = Math.hypot(position.x - x, position.y - y)
      if (distance < bestDistance) { bestDistance = distance; best = { split, index } }
    })
    check(trainPoints, 'train')
    if (showTestData) check(testPoints, 'test')
    onSelectPoint(best)
  }
  return (
    <div className="mx-auto aspect-square w-full max-w-[clamp(180px,calc(62.5dvh-330px),320px)] overflow-hidden rounded-md border border-gray-300 dark:border-gray-600 md:max-w-[clamp(180px,calc(105dvh-590px),360px)]">
      <canvas ref={canvasRef} width={OUTPUT_SIZE} height={OUTPUT_SIZE} onClick={selectPoint}
        aria-hidden="true" data-testid="nn-output-map" data-mode={showNeuronMap ? 'neuron' : 'prediction'}
        className="block h-full w-full cursor-crosshair" />
    </div>
  )
}

export function NeuralNetworkPlayground() {
  const settings = useNeuralNetworkPlayground()
  const { isReady, problem, dataset, noise, seed, testRatio, batchSize, features, hiddenLayers, activation, regularization, regularizationRate } = settings
  const datasets = problem === 'classification' ? CLASSIFICATION_DATASETS : REGRESSION_DATASETS
  const activeDataset = datasets.includes(dataset) ? dataset : datasets[0]
  const data = useMemo(() => {
    if (!isReady) return { train: [], test: [] }
    return splitTrainTest(generateNeuralNetworkDataset(activeDataset, { noise, seed }), testRatio, (seed + 1) >>> 0)
  }, [isReady, activeDataset, noise, seed, testRatio])
  const modelKey = JSON.stringify([problem, activeDataset, noise, seed, testRatio, batchSize, features, hiddenLayers, activation, regularization, regularizationRate])
  if (!isReady) return <div className="min-h-screen bg-gray-50 p-4 dark:bg-gray-900">Loading playground…</div>
  return <NeuralNetworkWorkspace modelKey={modelKey} settings={settings} datasets={datasets} activeDataset={activeDataset} data={data} />
}

function NeuralNetworkWorkspace({ modelKey, settings, datasets, activeDataset, data }: Readonly<{
  modelKey: string
  settings: ReturnType<typeof useNeuralNetworkPlayground>
  datasets: NeuralNetworkDatasetType[]
  activeDataset: NeuralNetworkDatasetType
  data: { train: DataPoint[]; test: DataPoint[] }
}>) {
  const {
    problem, setProblem, setDataset, noise, setNoise, seed, setSeed,
    batchSize, setBatchSize, learningRate, setLearningRate, activation, setActivation,
    regularization, setRegularization, regularizationRate, setRegularizationRate,
    hiddenLayers, setHiddenLayers, features, setFeatures, testRatio, setTestRatio,
    showTestData, setShowTestData, discretize, setDiscretize,
  } = settings
  const [showExplanation, setShowExplanation] = useState(false)
  const [isRelatedOpen, setIsRelatedOpen] = useState(false)
  const [activePanel, setActivePanel] = useState<'data' | 'network' | 'output'>('network')
  const [currentModelKey, setCurrentModelKey] = useState(modelKey)
  const [engine, setEngine] = useState(() => new NeuralNetworkEngine({
    points: data.train, testPoints: data.test, problem, features, batchSize, hiddenLayers,
    activation, learningRate, regularization, regularizationRate, seed,
    maxEpochs: MAX_EPOCHS, convergenceThreshold: 1e-7,
  }))
  const [engineState, setEngineState] = useState(() => engine.getState())
  const engineRef = useRef(engine)
  const workerRef = useRef<Worker | null>(null)
  const learningRateRef = useRef(learningRate)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isFastForwarding, setIsFastForwarding] = useState(false)
  const [workerError, setWorkerError] = useState<string | null>(null)
  const [selectedNeuron, setSelectedNeuron] = useState<NeuronSelection>({ layer: 1, neuron: 0 })
  const [selectedParameter, setSelectedParameter] = useState<ParameterSelection>({ layer: 1, neuron: 0, input: null })
  const [selectedPoint, setSelectedPoint] = useState<PointSelection | null>(null)
  const [showNeuronMap, setShowNeuronMap] = useState(false)

  if (currentModelKey !== modelKey) {
    const next = new NeuralNetworkEngine({
      points: data.train, testPoints: data.test, problem, features, batchSize, hiddenLayers,
      activation, learningRate, regularization, regularizationRate, seed,
      maxEpochs: MAX_EPOCHS, convergenceThreshold: 1e-7,
    })
    setCurrentModelKey(modelKey)
    setEngine(next)
    setEngineState(next.getState())
    setIsPlaying(false)
    setIsFastForwarding(false)
    setWorkerError(null)
    setSelectedNeuron({ layer: 1, neuron: 0 })
    setSelectedParameter({ layer: 1, neuron: 0, input: null })
    setSelectedPoint(null)
    setShowNeuronMap(false)
  }

  useLayoutEffect(() => {
    engineRef.current = engine
  }, [engine])
  useLayoutEffect(() => () => {
    workerRef.current?.terminate()
    workerRef.current = null
  }, [modelKey])
  const stopWorker = useCallback(() => {
    workerRef.current?.terminate()
    workerRef.current = null
    setIsPlaying(false)
    setIsFastForwarding(false)
  }, [])

  useEffect(() => {
    learningRateRef.current = learningRate
    engineRef.current.updateLearningRate(learningRate)
    const message: NeuralNetworkWorkerRequest = { type: 'learning-rate', learningRate }
    workerRef.current?.postMessage(message)
  }, [learningRate])

  const neuronTiles = useMemo(() => {
    const raw = Array.from({ length: TILE_RESOLUTION }, (_, x) =>
      Array.from({ length: TILE_RESOLUTION }, (_, y) =>
        engine.getActivationsAt(-DOMAIN + x / (TILE_RESOLUTION - 1) * 2 * DOMAIN, DOMAIN - y / (TILE_RESOLUTION - 1) * 2 * DOMAIN)
      )
    )
    return engineState.layers.map((layer, index) =>
      Array.from({ length: layer.neuronCount }, (_, neuron) =>
        Array.from({ length: TILE_RESOLUTION }, (_, x) =>
          Array.from({ length: TILE_RESOLUTION }, (_, y) => raw[x][y][index][neuron])
        )
      )
    )
  }, [engine, engineState])

  const point = selectedPoint ? data[selectedPoint.split][selectedPoint.index] : undefined
  const pointActivations = useMemo(() => {
    return point && engineState.layers.length ? engine.getActivationsAt(point.x, point.y) : null
  }, [engine, engineState, point])

  const busy = isPlaying || isFastForwarding
  const startWorker = (mode: 'play' | 'run') => {
    const current = engineRef.current
    if (!current || current.getState().stopReason) return
    setWorkerError(null)
    try {
      const worker = new Worker(new URL('../workers/neuralNetworkRunWorker.ts', import.meta.url), { type: 'module' })
      workerRef.current = worker
      setIsPlaying(mode === 'play')
      setIsFastForwarding(mode === 'run')
      worker.onmessage = (event: MessageEvent<NeuralNetworkWorkerResponse>) => {
        if (workerRef.current !== worker) return
        if (event.data.type === 'error') {
          setWorkerError(event.data.error)
          stopWorker()
          return
        }
        const next = NeuralNetworkEngine.fromSnapshot(event.data.snapshot)
        if (event.data.snapshot.config.learningRate !== learningRateRef.current) {
          next.updateLearningRate(learningRateRef.current)
        }
        engineRef.current = next
        setEngine(next)
        setEngineState(next.getState())
        if (event.data.type === 'done') stopWorker()
      }
      worker.onerror = (event) => {
        if (workerRef.current !== worker) return
        setWorkerError(`Training worker failed: ${event.message || 'unknown error'}`)
        stopWorker()
      }
      const message: NeuralNetworkWorkerRequest = { type: 'start', mode, snapshot: current.createSnapshot() }
      worker.postMessage(message)
    } catch (error_) {
      setWorkerError(error_ instanceof Error ? error_.message : 'Could not start training.')
      stopWorker()
    }
  }

  const handleReset = () => {
    stopWorker()
    setWorkerError(null)
    if (!engineRef.current) return
    engineRef.current.reset()
    setEngineState(engineRef.current.getState())
  }
  const handleStep = () => {
    if (!engineRef.current) return
    engineRef.current.step()
    setEngineState(engineRef.current.getState())
  }
  const handleLearningRate = (value: number) => {
    learningRateRef.current = value
    engineRef.current.updateLearningRate(value)
    setEngineState(engineRef.current.getState())
    setLearningRate(value)
  }
  const selectNeuron = (selection: NeuronSelection) => {
    setSelectedNeuron(selection)
    setSelectedParameter({ ...selection, input: null })
    setShowNeuronMap(true)
  }
  const selectParameter = (selection: ParameterSelection) => {
    setSelectedNeuron({ layer: selection.layer, neuron: selection.neuron })
    setSelectedParameter(selection)
    setShowNeuronMap(true)
  }
  const toggleFeature = (feature: NeuralNetworkFeature) => {
    const next = features.includes(feature) ? features.filter((item) => item !== feature) : [...features, feature]
    if (next.length) setFeatures(NEURAL_NETWORK_FEATURES.filter((item) => next.includes(item.id)).map((item) => item.id))
  }
  const selectProblem = (next: NeuralNetworkProblem) => {
    setProblem(next)
    setDataset(next === 'classification' ? 'circle' : 'plane')
  }
  const updateLayers = (index: number, delta: number) =>
    setHiddenLayers(hiddenLayers.map((count, i) => i === index ? Math.max(1, Math.min(8, count + delta)) : count))

  const selection = engineState && selectedNeuron.layer < engineState.layers.length &&
    selectedNeuron.neuron < engineState.layers[selectedNeuron.layer].neuronCount
    ? selectedNeuron
    : { layer: Math.max(1, (engineState?.layers.length ?? 2) - 1), neuron: 0 }
  const parameter = selectedParameter.layer === selection.layer && selectedParameter.neuron === selection.neuron &&
    (selectedParameter.input === null || (engineState && selectedParameter.input < engineState.layers[selection.layer].weights[selection.neuron].length))
    ? selectedParameter : { ...selection, input: null }
  const stopMessage = stopMessageFor(engineState?.stopReason)

  return (
    <div className="h-screen h-[100dvh] overflow-hidden bg-gray-50 p-4 text-gray-900 dark:bg-gray-900 dark:text-gray-100">
      <div className="flex h-full min-h-0 flex-col">
      <PlaygroundHeader title="Neural Network Playground" onOpenTheory={() => setShowExplanation(true)}>
        <ShareButton />
      </PlaygroundHeader>
      <p className="sr-only text-sm text-gray-600 dark:text-gray-300 sm:not-sr-only sm:mb-3 [@media(max-height:500px)]:sr-only">Choose data and build a network. Press Play to watch its predictions change as it learns.</p>

      <div className={`${cardClass} mb-3 shrink-0 p-2`} data-tour="playground-controls">
        <div className="flex flex-col gap-2 md:flex-row md:items-end [@media(max-height:500px)]:flex-row [@media(max-height:500px)]:items-end">
          <div className="flex shrink-0 items-center gap-2">
          <div className="flex gap-1">
            <Tooltip text={busy ? 'Pause training' : 'Play'}>
              <button type="button" aria-label={busy ? 'Pause training' : 'Play'} onClick={() => busy ? stopWorker() : startWorker('play')}
                disabled={!engine || (!busy && !!engineState?.stopReason)}
                className="flex h-8 w-8 items-center justify-center rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50">
                {busy ? <FaPause size={12} /> : <FaPlay size={12} />}
              </button>
            </Tooltip>
            <Tooltip text="Step one epoch"><button type="button" aria-label="Step one epoch" onClick={handleStep} disabled={busy || !engine || !!engineState?.stopReason} className={smallButtonClass + ' h-8 w-8'}><FaStepForward size={12} /></button></Tooltip>
            <Tooltip text="Run to stopping point"><button type="button" aria-label="Run to stopping point" onClick={() => startWorker('run')} disabled={busy || !engine || !!engineState?.stopReason} className={smallButtonClass + ' h-8 w-8'}><FaFastForward size={12} /></button></Tooltip>
            <Tooltip text="Reset network"><button type="button" aria-label="Reset network" onClick={handleReset} disabled={!engine} className={smallButtonClass + ' h-8 w-8'}><FaRedo size={12} /></button></Tooltip>
          </div>
          <div className="min-w-16 text-sm"><span className="block text-xs text-gray-500 dark:text-gray-400">Epoch</span><strong>{engineState?.epoch ?? 0}</strong></div>
          </div>
          <section aria-label="Training settings, scroll horizontally for more"
            className={`flex min-w-0 items-end gap-2 overflow-x-auto pb-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${scrollbarClass}`}>
          <label className="flex shrink-0 flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">Learning rate{' '}
            <select aria-label="Learning rate" value={learningRate} onChange={(event) => handleLearningRate(Number(event.target.value))} disabled={isFastForwarding} className={selectClass}>
              {LEARNING_RATE_PRESETS.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="flex shrink-0 flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">Activation{' '}
            <select aria-label="Activation" value={activation} disabled={busy} onChange={(event) => setActivation(event.target.value as ActivationFunction)} className={selectClass}>
              <option value="tanh">Tanh</option><option value="relu">ReLU</option><option value="sigmoid">Sigmoid</option><option value="linear">Linear</option>
            </select>
          </label>
          <label className="flex shrink-0 flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">Regularization{' '}
            <select aria-label="Regularization" value={regularization} disabled={busy} onChange={(event) => setRegularization(event.target.value as RegularizationType)} className={selectClass}>
              <option value="none">None</option><option value="l1">L1</option><option value="l2">L2</option>
            </select>
          </label>
          <label className="flex shrink-0 flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">Regularization rate{' '}
            <select aria-label="Regularization rate" value={regularizationRate} disabled={busy || regularization === 'none'} onChange={(event) => setRegularizationRate(Number(event.target.value))} className={selectClass}>
              {REG_RATE_PRESETS.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="flex shrink-0 flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">Problem{' '}
            <select aria-label="Problem type" value={problem} disabled={busy} onChange={(event) => selectProblem(event.target.value as NeuralNetworkProblem)} className={selectClass}>
              <option value="classification">Classification</option><option value="regression">Regression</option>
            </select>
          </label>
          </section>
        </div>
        {isFastForwarding && <output className="mt-1 block text-xs text-blue-600 dark:text-blue-300">Running to stopping point… Pause cancels this run.</output>}
        {(workerError || engineState?.error) && <p role="alert" className="mt-2 rounded bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">{workerError ?? engineState?.error}</p>}
        {stopMessage && <output className="mt-2 block text-xs text-gray-600 dark:text-gray-300">{stopMessage}</output>}
      </div>

      <nav aria-label="Playground sections" className="mb-2 flex shrink-0 gap-1 xl:hidden">
        {(['data', 'network', 'output'] as const).map((panel) => (
          <button key={panel} type="button" aria-controls={`nn-${panel}-panel`} aria-pressed={activePanel === panel}
            onClick={() => setActivePanel(panel)}
            className={`flex-1 rounded px-2 py-1.5 text-sm font-semibold ${activePanel === panel ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 dark:bg-gray-800 dark:text-gray-200'}`}>
            {NN_PANEL_LABELS[panel]}
          </button>
        ))}
      </nav>
      <main className="mb-8 grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-3 overflow-hidden xl:mb-0 xl:grid-cols-[minmax(210px,238px)_minmax(0,1fr)_minmax(270px,312px)] min-[1400px]:grid-cols-[minmax(210px,250px)_minmax(0,1fr)_minmax(300px,380px)]">
        <section id="nn-data-panel" className={`${cardClass} ${scrollbarClass} min-h-0 space-y-2 overflow-y-auto p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${activePanel === 'data' ? 'block' : 'hidden'} xl:block`} aria-labelledby="nn-data-title" data-tour="playground-parameters">
          <h2 id="nn-data-title" className="text-base font-bold">Data &amp; features</h2>
          <div>
            <p className="mb-1 text-xs font-semibold text-gray-600 dark:text-gray-300">Dataset</p>
            <div className={`grid gap-1 ${datasets.length > 2 ? 'grid-cols-4' : 'grid-cols-2'}`}>
              {datasets.map((type) => <DatasetThumb key={type} type={type} active={activeDataset === type} disabled={busy} onClick={() => setDataset(type)} />)}
            </div>
            {activeDataset === 'spiral' && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Spiral is challenging; try more neurons, features, or training data.</p>}
          </div>
          <div>
            <label htmlFor="nn-split" className="flex justify-between gap-2 text-xs"><span>Train / test</span><strong>{Math.round((1 - testRatio) * 100)}% / {Math.round(testRatio * 100)}%</strong></label>
            <input id="nn-split" type="range" aria-label="Training data" aria-valuetext={`${Math.round((1 - testRatio) * 100)}% training, ${Math.round(testRatio * 100)}% testing`} min={10} max={90} step={10} value={Math.round((1 - testRatio) * 100)} disabled={busy}
              onChange={(event) => setTestRatio(1 - Number(event.target.value) / 100)} className={rangeClass} />
          </div>
          <div>
            <label htmlFor="nn-noise" className="flex justify-between text-xs"><span>Noise</span><strong>{Math.round(noise * 100)}%</strong></label>
            <input id="nn-noise" type="range" aria-valuetext={`${Math.round(noise * 100)}% noise`} min={0} max={50} step={5} value={Math.round(noise * 100)} disabled={busy}
              onChange={(event) => setNoise(Number(event.target.value) / 100)} className={rangeClass} />
          </div>
          <div>
            <label htmlFor="nn-batch" className="flex justify-between text-xs"><span>Batch size <span className="text-gray-500 dark:text-gray-400">(examples/update)</span></span><strong>{batchSize}</strong></label>
            <input id="nn-batch" type="range" aria-label="Batch size" aria-valuetext={`${batchSize} examples per update`} min={1} max={200} step={1} value={batchSize} disabled={busy}
              onChange={(event) => setBatchSize(Number(event.target.value))} className={rangeClass} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" disabled={busy} onClick={() => setSeed((seed + 1) >>> 0)}
              className="rounded border border-gray-300 px-2 py-1.5 text-xs font-semibold hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-700">Regenerate data</button>
            <span className="text-xs text-gray-500 dark:text-gray-400">Seed: {seed}</span>
          </div>
          <fieldset className="border-t border-gray-200 pt-3 dark:border-gray-700">
            <legend className="px-1 text-xs font-semibold">Input features</legend>
            <div className="grid grid-cols-3 gap-x-1 gap-y-1">
              {NEURAL_NETWORK_FEATURES.map((feature) => (
                <label key={feature.id} className="flex min-h-6 items-center gap-1.5 text-xs [@media(pointer:coarse)]:min-h-11">
                  <input type="checkbox" checked={features.includes(feature.id)} disabled={busy || (features.length === 1 && features[0] === feature.id)}
                    onChange={() => toggleFeature(feature.id)} className={checkboxClass} />{feature.label}
                </label>
              ))}
            </div>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">At least one feature is required.</p>
          </fieldset>
        </section>

        <section id="nn-network-panel" className={`${cardClass} ${scrollbarClass} min-h-0 min-w-0 space-y-1.5 overflow-y-auto p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${activePanel === 'network' ? 'block' : 'hidden'} xl:block`} aria-labelledby="nn-network-title">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-2"><h2 id="nn-network-title" className="text-base font-bold">Network</h2><p className="text-xs text-gray-500 dark:text-gray-400">Inputs → learned patterns → prediction</p></div>
            <div className="flex items-center gap-1 text-xs">
              <span>Hidden layers: {hiddenLayers.length}</span>
              <button type="button" aria-label="Remove hidden layer" onClick={() => setHiddenLayers(hiddenLayers.slice(0, -1))} disabled={busy || !hiddenLayers.length} className={smallButtonClass}><FaMinus size={9} /></button>
              <button type="button" aria-label="Add hidden layer" onClick={() => setHiddenLayers([...hiddenLayers, 4])} disabled={busy || hiddenLayers.length >= 6} className={smallButtonClass}><FaPlus size={9} /></button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {hiddenLayers.map((count, index) => <div key={index} className="flex items-center gap-1 rounded bg-gray-100 px-2 text-xs dark:bg-gray-900">
              <span>Layer {index + 1}: {count} {count === 1 ? 'neuron' : 'neurons'}</span>
              <button type="button" aria-label={`Remove neuron from hidden layer ${index + 1}`} onClick={() => updateLayers(index, -1)} disabled={busy || count <= 1} className={smallButtonClass}><FaMinus size={8} /></button>
              <button type="button" aria-label={`Add neuron to hidden layer ${index + 1}`} onClick={() => updateLayers(index, 1)} disabled={busy || count >= 8} className={smallButtonClass}><FaPlus size={8} /></button>
            </div>)}
          </div>
          {engineState && <NetworkDiagram layers={engineState.layers} tiles={neuronTiles} features={features} selected={selection} parameter={parameter}
            onSelectNeuron={selectNeuron} onSelectWeight={selectParameter} />}
          <p className="text-xs text-gray-500 dark:text-gray-400">Select a neuron or connection. Blue = positive, orange = negative; thicker = stronger.</p>
          {engineState && <div className="grid gap-4 border-t border-gray-200 pt-2 dark:border-gray-700 lg:grid-cols-2">
            <NeuronInspector state={engineState} tiles={neuronTiles} selection={selection} parameter={parameter} features={features}
              pointActivations={pointActivations} disabled={busy} onSelectParameter={selectParameter} onSave={(value) => {
                if (!engineRef.current) throw new Error('The model is not ready.')
                engineRef.current.setParameter(parameter.layer, parameter.neuron, parameter.input, value)
                setEngineState(engineRef.current.getState())
              }} />
            <LossChart state={engineState} />
          </div>}
        </section>

        <section id="nn-output-panel" className={`${cardClass} ${scrollbarClass} min-h-0 min-w-0 space-y-1 overflow-y-auto p-3 pt-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 xl:pb-12 ${activePanel === 'output' ? 'block' : 'hidden'} xl:block`} aria-labelledby="nn-output-title">
          <div className="flex items-center justify-between gap-2"><h2 id="nn-output-title" className="text-base font-bold">Output</h2>
            <div className="flex items-center gap-2">
            {problem === 'classification' && engineState?.testAccuracy !== null && engineState?.testAccuracy !== undefined &&
              <span className="text-xs text-gray-500 dark:text-gray-400">Test accuracy: {(engineState.testAccuracy * 100).toFixed(1)}%</span>}
            <span className="rounded bg-gray-100 px-2 py-1 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-200">
              {trainingStatusLabel(busy, engineState?.stopReason, engineState?.epoch)}
            </span>
            </div>
          </div>
          {engineState && <div className="grid grid-cols-2 gap-2 text-sm">
            <div className="rounded bg-gray-50 px-2 py-1 dark:bg-gray-900"><span className="block text-xs text-gray-500 dark:text-gray-400">Training loss</span><strong>{engineState.loss.toFixed(3)}</strong></div>
            <div className="rounded bg-gray-50 px-2 py-1 dark:bg-gray-900"><span className="block text-xs text-gray-500 dark:text-gray-400">Test loss</span><strong>{engineState.testLoss?.toFixed(3) ?? '—'}</strong></div>
          </div>}
          <div className="flex flex-wrap gap-1 text-xs">
            <button type="button" aria-pressed={!showNeuronMap} onClick={() => setShowNeuronMap(false)}
              className={`rounded border px-2 py-1 ${!showNeuronMap ? 'border-blue-500 text-blue-600 dark:text-blue-300' : 'border-gray-300 dark:border-gray-600'}`}>Prediction map</button>
            <button type="button" aria-pressed={showNeuronMap} onClick={() => setShowNeuronMap(true)}
              className={`rounded border px-2 py-1 ${showNeuronMap ? 'border-blue-500 text-blue-600 dark:text-blue-300' : 'border-gray-300 dark:border-gray-600'}`}>Selected neuron</button>
          </div>
          {engine && engineState && <OutputPlot engine={engine} state={engineState} problem={problem} trainPoints={data.train} testPoints={data.test}
            showTestData={showTestData} discretize={discretize} selectedPoint={selectedPoint} selectedNeuron={selection}
            showNeuronMap={showNeuronMap} onSelectPoint={setSelectedPoint} />}
          <p className="text-center text-xs text-gray-500 dark:text-gray-400">x₁ → · x₂ ↑ · range −6 to 6</p>
          {mapNote(showNeuronMap, problem)}
          <div className="flex flex-wrap gap-3 text-xs">
            <label className="flex min-h-5 items-center gap-1.5 [@media(pointer:coarse)]:min-h-11"><input type="checkbox" checked={showTestData} onChange={(event) => {
              setShowTestData(event.target.checked)
              if (!event.target.checked && selectedPoint?.split === 'test') setSelectedPoint(null)
            }} className={checkboxClass} />Show test data</label>
            {problem === 'classification' && <label className="flex min-h-5 items-center gap-1.5 [@media(pointer:coarse)]:min-h-11"><input type="checkbox" checked={discretize} disabled={showNeuronMap} onChange={(event) => setDiscretize(event.target.checked)} className={checkboxClass} />Discretize output</label>}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">White outline: train · dark outline: test.</p>
          <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300"><span className="shrink-0">Inspect point</span>
            <select aria-label="Inspect data point" value={selectedPoint ? `${selectedPoint.split}:${selectedPoint.index}` : ''} className={`${selectClass} min-w-0 flex-1`}
              onChange={(event) => {
                if (!event.target.value) { setSelectedPoint(null); return }
                const [split, index] = event.target.value.split(':')
                setSelectedPoint({ split: split === 'test' ? 'test' : 'train', index: Number(index) })
              }}>
              <option value="">None selected</option>
              {(['train', 'test'] as const).map((split) => <optgroup key={split} label={split === 'train' ? 'Training' : 'Test'} disabled={split === 'test' && !showTestData}>
                {data[split].map((item, index) => <option key={index} value={`${split}:${index}`}>{index + 1}: ({item.x.toFixed(2)}, {item.y.toFixed(2)})</option>)}
              </optgroup>)}
            </select>
          </label>
          {point && engine && <div className="rounded bg-gray-50 p-2 text-xs dark:bg-gray-900">
            <p><strong>{selectedPoint?.split === 'train' ? 'Training' : 'Test'} point</strong> ({point.x.toFixed(2)}, {point.y.toFixed(2)})</p>
            <p className="mt-1">Target: {point.label?.toFixed(problem === 'classification' ? 0 : 3)} · {problem === 'classification' ? 'Probability of class 1' : 'Prediction'}: {engine.getOutputAt(point.x, point.y).toFixed(3)}</p>
          </div>}
        </section>
      </main>
      <div className="fixed bottom-0 right-4 z-50 w-96 max-w-[calc(100vw-2rem)]">
        <div className={`rounded-t-lg border border-b-0 border-gray-200 bg-white shadow-2xl transition-opacity dark:border-gray-700 dark:bg-gray-800 ${isRelatedOpen ? 'opacity-100' : 'opacity-60 hover:opacity-100'}`}>
          <button type="button" aria-label="Toggle related algorithms" aria-expanded={isRelatedOpen} aria-controls="nn-related-algorithms"
            onClick={() => setIsRelatedOpen(!isRelatedOpen)} data-tour="playground-related"
            className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-gray-50 dark:hover:bg-gray-700">
            <span className="text-sm font-semibold text-gray-950 dark:text-white">Related Algorithms</span>
            <svg className={`h-5 w-5 text-gray-600 transition-transform dark:text-gray-400 ${isRelatedOpen ? 'rotate-180' : ''}`}
              fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
            </svg>
          </button>
          {isRelatedOpen && <div id="nn-related-algorithms" className={`max-h-[60vh] overflow-y-auto border-t border-gray-200 px-4 pb-4 pt-2 dark:border-gray-700 ${scrollbarClass}`}>
            <RelatedAlgorithms route="neural-network-playground" type="ml" compact />
          </div>}
        </div>
      </div>
      </div>
      <TheoryModal isOpen={showExplanation} onClose={() => setShowExplanation(false)}
        theoryFile="/theory/ml/neural-network-playground.md" title="Understanding Neural Networks" />
    </div>
  )
}
