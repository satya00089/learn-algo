'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FaFastForward, FaPause, FaPlay, FaRedo, FaStepForward } from 'react-icons/fa'
import { PlaygroundHeader } from '@/components/PlaygroundHeader'
import { RelatedAlgorithms } from '@/components/RelatedAlgorithms'
import { TheoryModal } from '@/components/TheoryModal'
import { ShareButton, Tooltip } from '@/core/controls'
import { AUTOENCODER_SIDE, type AutoencoderSample } from '../data/autoencoderDataset'
import {
  CNN_DATASET_KINDS,
  CNN_DATASET_LABELS,
  createCNNDataset,
  type CNNDataset,
} from '../data/cnnDataset'
import {
  CNN_KERNEL_SIDE,
  CNNEngine,
  cnnGeometry,
  type CNNPadding,
  type CNNConfig,
  type CNNSnapshot,
  type CNNState,
} from '../engines/CNNEngine'
import { CNN_LEARNING_RATES, useCNNPlayground } from '../hooks/useCNNPlayground'
import { ImagePixelGrid, PixelThumbnail } from '../visualizers/ImagePixelGrid'
import { PixelDrawPad, type PadTool } from '../visualizers/PixelDrawPad'
import { divergingColor } from '../visualizers/neuralNetworkVisualizer'
import type { CNNWorkerRequest, CNNWorkerResponse } from '../workers/cnnWorker'

const MAX_EPOCHS = 200
const SCAN_INTERVAL_MS = 400
const BLANK_IMAGE = new Array<number>(AUTOENCODER_SIDE * AUTOENCODER_SIDE).fill(0)
const cardClass = 'rounded-lg border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800'
const fieldClass = 'rounded border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900 [color-scheme:light] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 dark:[color-scheme:dark] [@media(pointer:coarse)]:min-h-11'
const rangeClass = 'themed-range nn-range mt-1 h-2 w-full cursor-pointer rounded-lg bg-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-gray-700'
const scrollbarClass = '[scrollbar-width:thin] [scrollbar-color:#9ca3af_#e5e7eb] dark:[scrollbar-color:#4b5563_#1f2937] [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-gray-200 dark:[&::-webkit-scrollbar-track]:bg-gray-800 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-gray-400 dark:[&::-webkit-scrollbar-thumb]:bg-gray-600'
const iconButtonClass = 'inline-flex h-8 w-8 items-center justify-center rounded border border-gray-300 text-gray-700 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700'

type Settings = ReturnType<typeof useCNNPlayground>
type ImageSource = 'dataset' | 'draw'

// toFixed can print "-0.00"; show a plain zero instead.
const fixed = (value: number, digits: number) => {
  const text = value.toFixed(digits)
  return Number(text) === 0 ? (0).toFixed(digits) : text
}
const variantNumber = (sample: AutoencoderSample) => Number(sample.label.split(' ').pop() ?? 0)

function ImagePicker({ dataset, selected, onSelect }: Readonly<{
  dataset: CNNDataset
  selected: AutoencoderSample
  onSelect: (id: string) => void
}>) {
  const variants = useMemo(() => [...dataset.test, ...dataset.train]
    .filter((item) => item.family === selected.family)
    .sort((a, b) => variantNumber(a) - variantNumber(b)), [dataset, selected.family])
  const changeClass = (family: string) => {
    const first = dataset.test.find((item) => item.family === family) ?? dataset.train.find((item) => item.family === family)
    if (first) onSelect(first.id)
  }
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <label htmlFor="cnn-class" className="shrink-0 text-xs font-semibold">Class</label>
        <select id="cnn-class" name="cnn-class" value={selected.family} onChange={(event) => changeClass(event.target.value)}
          className={`${fieldClass} min-w-0 flex-1 cursor-pointer`}>
          {dataset.classes.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      </div>
      <fieldset className="m-0 min-w-0 border-0 p-0" aria-label={`${selected.family} images`}>
        <div className="mb-1 flex items-center justify-between text-xs font-semibold">
          <span>Pick an image</span>
          <span className="font-normal text-gray-500 dark:text-gray-400"><span className="rounded bg-amber-500 px-1 text-[10px] font-bold text-black">H</span> held-out</span>
        </div>
        <div className="grid grid-cols-6 gap-1.5" data-testid="cnn-image-picker">
          {variants.map((item) => {
            const active = item.id === selected.id
            const heldOut = item.split === 'test'
            return (
              <button key={item.id} type="button" onClick={() => onSelect(item.id)} aria-pressed={active}
                aria-label={`${item.label}, ${heldOut ? 'held-out' : 'training'} image`} title={`${item.label} (${heldOut ? 'held-out' : 'training'})`}
                data-image-id={item.id}
                className={`relative rounded p-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${active
                  ? 'bg-blue-600 ring-2 ring-blue-600' : 'bg-gray-300 hover:bg-gray-400 dark:bg-gray-600 dark:hover:bg-gray-500'}`}>
                <PixelThumbnail pixels={item.input} />
                {heldOut && <span aria-hidden="true" className="absolute -right-1 -top-1 rounded bg-amber-500 px-1 text-[9px] font-bold leading-3 text-black">H</span>}
              </button>
            )
          })}
        </div>
      </fieldset>
    </div>
  )
}
type Panel = 'data' | 'convolution' | 'prediction'
const PANEL_LABELS: Record<Panel, string> = { data: 'Image', convolution: 'Convolution', prediction: 'Prediction' }

function trainingStatus(busy: boolean, epoch: number): string {
  if (busy) return 'Training'
  if (epoch === 0) return 'Untrained'
  if (epoch >= MAX_EPOCHS) return 'Epoch limit reached'
  return 'Paused'
}

function drawnPredictionNote(blank: boolean, epoch: number, confidencePercent: string): string {
  if (blank) return 'The canvas is blank, so this prediction is meaningless. Draw something.'
  if (epoch === 0) return 'The model is untrained, so predictions are near-random. Press Run first.'
  return `Confidence ${confidencePercent}% after ${epoch} epochs.`
}

function FeatureGrid({ values, side, selected, label, testId }: Readonly<{
  values: number[]
  side: number
  selected: number
  label: string
  testId: string
}>) {
  const max = Math.max(0.000001, ...values.map(Math.abs))
  return (
    <div role="img" aria-label={`${label}, ${side} by ${side}. Selected value ${values[selected].toFixed(3)}.`}
      data-testid={testId}
      className="grid aspect-square w-full gap-px overflow-hidden rounded border border-gray-400 bg-gray-500 p-px dark:border-gray-500"
      style={{ gridTemplateColumns: `repeat(${side}, minmax(0, 1fr))` }}>
      {values.map((value, index) => (
        <span key={index} aria-hidden="true" data-value={value} data-selected={index === selected ? 'true' : undefined}
          className={index === selected ? 'z-10 ring-2 ring-inset ring-gray-900 dark:ring-white' : ''}
          style={{ backgroundColor: divergingColor(value, max) }} />
      ))}
    </div>
  )
}

function LossChart({ state }: Readonly<{ state: CNNState }>) {
  const max = Math.max(0.001, ...state.trainHistory, ...state.testHistory)
  const points = (values: number[]) => values.map((value, index) => {
    const x = 8 + index / Math.max(1, values.length - 1) * 284
    const y = 8 + (1 - value / max) * 72
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
  return (
    <div data-tour="playground-insights" className="border-t border-gray-200 pt-2 dark:border-gray-700">
      <div className="flex items-center justify-between gap-1">
        <h3 className="text-sm font-semibold">Loss over epochs</h3>
        <span className="text-[11px] text-gray-500 dark:text-gray-400"><span className="text-blue-600">━</span> Train <span className="ml-1 text-orange-500">━</span> Test</span>
      </div>
      <svg viewBox="0 0 300 88" role="img"
        aria-label={`Training loss ${state.trainLoss.toFixed(3)}, test loss ${state.testLoss.toFixed(3)} at epoch ${state.epoch}`}
        className="mt-1 h-16 w-full">
        <line x1="8" y1="80" x2="292" y2="80" stroke="#9ca3af" strokeWidth="1" />
        <polyline points={points(state.trainHistory)} fill="none" stroke="#2563eb" strokeWidth="2" />
        <polyline points={points(state.testHistory)} fill="none" stroke="#f97316" strokeWidth="2" />
        {state.epoch === 0 && <>
          <circle cx="8" cy={8 + (1 - state.trainLoss / max) * 72} r="2" fill="#2563eb" />
          <circle cx="8" cy={8 + (1 - state.testLoss / max) * 72} r="2" fill="#f97316" />
        </>}
      </svg>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded bg-gray-50 p-2 dark:bg-gray-900"><span className="block text-gray-500 dark:text-gray-400">Train loss</span><strong>{state.trainLoss.toFixed(3)}</strong></div>
        <div className="rounded bg-gray-50 p-2 dark:bg-gray-900"><span className="block text-gray-500 dark:text-gray-400">Test loss</span><strong>{state.testLoss.toFixed(3)}</strong></div>
      </div>
      <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">Cross-entropy per image; lower is better.</p>
    </div>
  )
}

function Workspace({ settings, dataset, modelKey }: Readonly<{
  settings: Settings
  dataset: CNNDataset
  modelKey: string
}>) {
  const config = useMemo<CNNConfig>(() => ({
    train: dataset.train,
    test: dataset.test,
    classes: dataset.classes,
    filters: settings.filters,
    learningRate: settings.learningRate,
    seed: settings.seed,
    padding: settings.padding,
    batchSize: 8,
    maxEpochs: MAX_EPOCHS,
  }), [dataset, settings.filters, settings.learningRate, settings.seed, settings.padding])
  const geo = cnnGeometry(settings.padding)
  const [snapshot, setSnapshot] = useState<CNNSnapshot>(() => new CNNEngine(config).createSnapshot())
  const [currentModelKey, setCurrentModelKey] = useState(modelKey)
  const [sampleId, setSampleId] = useState(dataset.test[0].id)
  const [filter, setFilter] = useState(0)
  // One window control: a position on the feature map (left to right, then top to bottom).
  // It starts paused at the top-left; Play sweeps it across the image.
  const [playing, setPlaying] = useState(false)
  const [windowPosition, setWindowPosition] = useState(0)
  const position = Math.min(windowPosition, geo.windows - 1)
  const row = Math.floor(position / geo.featureSide)
  const column = position % geo.featureSide
  // The 3x3 window's top-left corner in the image; with padding it can start outside the image (zeros there).
  const inputRow = row - settings.padding
  const inputColumn = column - settings.padding
  const [source, setSource] = useState<ImageSource>('dataset')
  const [drawing, setDrawing] = useState<number[]>(BLANK_IMAGE)
  const [tool, setTool] = useState<PadTool>('ink')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel>('convolution')
  const workerRef = useRef<Worker | null>(null)
  if (currentModelKey !== modelKey) {
    setCurrentModelKey(modelKey)
    setSnapshot(new CNNEngine(config).createSnapshot())
    setFilter(0)
    // Keep the chosen image across noise/filter changes; fall back only when it is not in the new dataset.
    if (![...dataset.test, ...dataset.train].some((item) => item.id === sampleId)) setSampleId(dataset.test[0].id)
    setBusy(false)
    setError(null)
  }
  const engine = useMemo(() => CNNEngine.fromSnapshot(snapshot), [snapshot])
  const datasetSample = [...dataset.test, ...dataset.train].find((item) => item.id === sampleId) ?? dataset.test[0]
  const drawn = source === 'draw'
  const sample: AutoencoderSample = drawn
    ? { id: 'drawing', label: 'Your drawing', family: '', clean: drawing, input: drawing, split: 'test' }
    : datasetSample
  const blankDrawing = drawing.every((value) => value === 0)
  const result = engine.forward(sample.input)
  const selectedFilter = Math.min(filter, result.convolution.length - 1)
  const kernel = snapshot.parameters.kernels[selectedFilter]
  const bias = snapshot.parameters.convolutionBiases[selectedFilter]
  const featureIndex = row * geo.featureSide + column
  const poolRow = Math.floor(row / 2)
  const poolColumn = Math.floor(column / 2)
  const poolIndex = poolRow * geo.poolSide + poolColumn
  const pixelAt = (r: number, c: number) =>
    r >= 0 && r < AUTOENCODER_SIDE && c >= 0 && c < AUTOENCODER_SIDE ? sample.input[r * AUTOENCODER_SIDE + c] : 0
  const patch = Array.from({ length: CNN_KERNEL_SIDE * CNN_KERNEL_SIDE }, (_, index) =>
    pixelAt(inputRow + Math.floor(index / CNN_KERNEL_SIDE), inputColumn + index % CNN_KERNEL_SIDE))
  const productSum = kernel.reduce((sum, weight, index) => sum + weight * patch[index], 0)
  const poolValues = [0, 1, 2, 3].map((index) =>
    result.activation[selectedFilter][(poolRow * 2 + Math.floor(index / 2)) * geo.featureSide + poolColumn * 2 + index % 2])
  const predictionIndex = result.probabilities.indexOf(Math.max(...result.probabilities))
  const classes = dataset.classes
  const state = snapshot.state

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => setWindowPosition((current) => (Math.min(current, geo.windows - 1) + 1) % geo.windows), SCAN_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [playing, geo.windows])

  useLayoutEffect(() => () => {
    workerRef.current?.terminate()
    workerRef.current = null
  }, [modelKey])

  const stop = () => {
    workerRef.current?.terminate()
    workerRef.current = null
    setBusy(false)
  }

  const start = (mode: CNNWorkerRequest['mode']) => {
    if (workerRef.current || state.epoch >= MAX_EPOCHS) return
    setError(null)
    try {
      const worker = new Worker(new URL('../workers/cnnWorker.ts', import.meta.url))
      workerRef.current = worker
      setBusy(true)
      worker.onmessage = (event: MessageEvent<CNNWorkerResponse>) => {
        if (workerRef.current !== worker) return
        if (event.data.type === 'error') {
          setError(event.data.error)
          stop()
          return
        }
        setSnapshot(event.data.snapshot)
        if (event.data.type === 'done') stop()
      }
      worker.onerror = (event) => {
        if (workerRef.current !== worker) return
        setError(event.message || 'The training worker failed.')
        stop()
      }
      const request: CNNWorkerRequest = { type: 'start', mode, snapshot }
      worker.postMessage(request)
    } catch (workerError) {
      stop()
      setError(workerError instanceof Error ? workerError.message : 'Could not start training.')
    }
  }

  const reset = () => {
    stop()
    setSnapshot(new CNNEngine(config).createSnapshot())
    setError(null)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={`${cardClass} mb-2 shrink-0 p-2`} data-tour="playground-controls">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1">
            <Tooltip text={busy ? 'Pause training' : 'Play'}>
              <button type="button" aria-label={busy ? 'Pause training' : 'Play'} onClick={() => busy ? stop() : start('play')}
                disabled={!busy && state.epoch >= MAX_EPOCHS}
                className="flex h-8 w-8 items-center justify-center rounded bg-blue-600 text-white hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-40">
                {busy ? <FaPause size={12} /> : <FaPlay size={12} />}
              </button>
            </Tooltip>
            <Tooltip text="Step one epoch"><button type="button" aria-label="Step one epoch" onClick={() => start('step')} disabled={busy || state.epoch >= MAX_EPOCHS} className={iconButtonClass}><FaStepForward size={12} /></button></Tooltip>
            <Tooltip text="Run to epoch limit"><button type="button" aria-label="Run to epoch limit" onClick={() => start('run')} disabled={busy || state.epoch >= MAX_EPOCHS} className={iconButtonClass}><FaFastForward size={12} /></button></Tooltip>
            <Tooltip text="Reset CNN"><button type="button" aria-label="Reset CNN" onClick={reset} className={iconButtonClass}><FaRedo size={12} /></button></Tooltip>
          </div>
          <div className="h-6 w-px bg-gray-300 dark:bg-gray-600" />
          <div className="text-sm"><span className="text-xs text-gray-500 dark:text-gray-400">Epoch </span><strong data-testid="cnn-epoch">{state.epoch}</strong><span className="text-xs text-gray-500 dark:text-gray-400"> / {MAX_EPOCHS}</span></div>
          <output className="rounded bg-gray-100 px-2 py-1 text-xs text-gray-700 dark:bg-gray-700 dark:text-gray-200">
            {trainingStatus(busy, state.epoch)}
          </output>
          <div className="h-6 w-px bg-gray-300 dark:bg-gray-600" />
          <fieldset className="m-0 min-w-0 border-0 p-0 flex items-center gap-1.5" aria-label="Image dataset">
            <span className="text-xs font-semibold">Images</span>
            <div className="flex gap-0.5 rounded-lg bg-gray-100 p-0.5 dark:bg-gray-900">
              {CNN_DATASET_KINDS.map((kind) => (
                <button key={kind} type="button" disabled={busy} aria-pressed={settings.datasetKind === kind}
                  onClick={() => settings.setDatasetKind(kind)}
                  className={`rounded px-2 py-1 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-60 [@media(pointer:coarse)]:min-h-11 ${settings.datasetKind === kind
                    ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-700 hover:bg-gray-200 dark:text-gray-200 dark:hover:bg-gray-700'}`}>
                  {CNN_DATASET_LABELS[kind]}
                </button>
              ))}
            </div>
          </fieldset>
        </div>
        {error && <p role="alert" className="mt-2 rounded bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">{error}</p>}
      </div>

      <nav aria-label="Playground sections" className="mb-2 flex shrink-0 gap-1 xl:hidden">
        {(['data', 'convolution', 'prediction'] as const).map((name) => (
          <button key={name} type="button" aria-controls={`cnn-${name}-panel`} aria-pressed={panel === name}
            onClick={() => setPanel(name)}
            className={`flex-1 rounded px-2 py-1.5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${panel === name ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 dark:bg-gray-800 dark:text-gray-200'}`}>
            {PANEL_LABELS[name]}
          </button>
        ))}
      </nav>

      <main className="mb-8 grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-3 overflow-hidden xl:mb-0 xl:grid-cols-[minmax(220px,265px)_minmax(0,1fr)_minmax(280px,350px)]">
        <section id="cnn-data-panel" aria-labelledby="cnn-data-title" data-tour="playground-parameters"
          className={`${cardClass} ${scrollbarClass} min-h-0 space-y-2 overflow-y-auto p-3 pb-14 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 xl:pb-3 ${panel === 'data' ? 'block' : 'hidden'} xl:block`}>
          <h2 id="cnn-data-title" className="text-base font-bold">Image &amp; settings</h2>
          <fieldset className="m-0 min-w-0 border-0 p-0 grid grid-cols-2 gap-0.5 rounded-lg bg-gray-100 p-0.5 dark:bg-gray-900" aria-label="Image source">
            {([['dataset', 'Dataset image'], ['draw', 'Draw your own']] as const).map(([value, text]) => (
              <button key={value} type="button" aria-pressed={source === value} onClick={() => setSource(value)}
                className={`rounded px-2 py-1 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 [@media(pointer:coarse)]:min-h-11 ${source === value
                  ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-700 hover:bg-gray-200 dark:text-gray-200 dark:hover:bg-gray-700'}`}>{text}</button>
            ))}
          </fieldset>
          {drawn ? (
            <div className="space-y-1.5">
              <div className="mx-auto w-full max-w-40">
                <PixelDrawPad pixels={drawing} onChange={setDrawing} tool={tool} window={{ row: inputRow, column: inputColumn, side: CNN_KERNEL_SIDE }} />
              </div>
              <fieldset className="m-0 min-w-0 border-0 p-0 flex items-center gap-1" aria-label="Drawing tools">
                {(['ink', 'erase'] as const).map((name) => (
                  <button key={name} type="button" aria-pressed={tool === name} onClick={() => setTool(name)}
                    className={`rounded border px-2 py-1 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 [@media(pointer:coarse)]:min-h-11 ${tool === name
                      ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-300 hover:bg-gray-100 dark:border-gray-600 dark:hover:bg-gray-700'}`}>{name === 'ink' ? 'Draw' : 'Erase'}</button>
                ))}
                <button type="button" onClick={() => setDrawing([...datasetSample.clean])}
                  title={`Copy ${datasetSample.label} (without noise) to edit`} aria-label="Copy dataset image to canvas"
                  className="rounded border border-gray-300 px-2 py-1 text-xs font-semibold hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 dark:border-gray-600 dark:hover:bg-gray-700 [@media(pointer:coarse)]:min-h-11">Copy</button>
                <button type="button" onClick={() => setDrawing(BLANK_IMAGE)} disabled={blankDrawing}
                  className="ml-auto rounded border border-gray-300 px-2 py-1 text-xs font-semibold hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-40 dark:border-gray-600 dark:hover:bg-gray-700 [@media(pointer:coarse)]:min-h-11">Clear</button>
              </fieldset>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">Click or drag to draw a {dataset.kind === 'digits' ? 'digit' : 'shape'}; the prediction updates live. This tiny model saw few examples, so expect mistakes.</p>
            </div>
          ) : (
            <>
              <ImagePicker dataset={dataset} selected={datasetSample} onSelect={setSampleId} />
              <div className="mx-auto w-full max-w-24">
                <ImagePixelGrid pixels={sample.input} label={`Noisy ${sample.label}`} testId="cnn-input"
                  window={{ row: inputRow, column: inputColumn, side: CNN_KERNEL_SIDE }} />
              </div>
              <p className="text-center text-[11px] text-gray-500 dark:text-gray-400">{sample.split === 'test' ? 'Held-out' : 'Training'} image &middot; blue box = 3×3 window</p>
            </>
          )}
          <div>
            <label htmlFor="cnn-noise" className="flex justify-between gap-2 text-xs font-semibold"><span>Noise (pixel flips)</span><span>{settings.noisePercent}%</span></label>
            <input id="cnn-noise" type="range" min={0} max={30} step={5} value={settings.noisePercent} disabled={busy}
              aria-valuetext={`${settings.noisePercent}% pixel flip probability`}
              onChange={(event) => settings.setNoisePercent(Number(event.target.value))} className={rangeClass} />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label htmlFor="cnn-filters" className="flex justify-between gap-2 text-xs font-semibold"><span>Filters</span><span>{settings.filters}</span></label>
              <input id="cnn-filters" type="range" min={1} max={6} step={1} value={settings.filters} disabled={busy}
                onChange={(event) => settings.setFilters(Number(event.target.value))} className={`${rangeClass} !mt-2.5`} />
            </div>
            <div>
              <label htmlFor="cnn-rate" className="block text-xs font-semibold">Rate</label>
              <select id="cnn-rate" name="cnn-rate" value={settings.learningRate} disabled={busy} onChange={(event) => settings.setLearningRate(Number(event.target.value))}
                className={`${fieldClass} mt-0.5 w-full cursor-pointer px-1.5`} aria-label="Learning rate">
                {CNN_LEARNING_RATES.map((rate) => <option key={rate} value={rate}>{rate}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="cnn-padding" className="block text-xs font-semibold" title="Zero padding adds a blank border so edge pixels get a full 3×3 window">Padding</label>
              <select id="cnn-padding" name="cnn-padding" value={settings.padding} disabled={busy}
                onChange={(event) => settings.setPadding(Number(event.target.value) as CNNPadding)}
                className={`${fieldClass} mt-0.5 w-full cursor-pointer px-1.5`}>
                <option value={0}>None</option>
                <option value={1}>1 px</option>
              </select>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <button type="button" disabled={busy} onClick={() => settings.setSeed((settings.seed + 1) >>> 0)}
              className="rounded border border-gray-300 px-2 py-1.5 text-xs font-semibold hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-700">Regenerate data</button>
            <span className="text-xs text-gray-500 dark:text-gray-400">Seed: {settings.seed}</span>
          </div>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">Settings reset training. Links share settings and seed, not weights.</p>
        </section>

        <section id="cnn-convolution-panel" aria-labelledby="cnn-convolution-title"
          className={`${cardClass} ${scrollbarClass} min-h-0 space-y-2 overflow-y-auto p-3 pb-14 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 xl:pb-3 ${panel === 'convolution' ? 'block' : 'hidden'} xl:block`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="cnn-convolution-title" className="text-base font-bold">Inside the CNN</h2>
            <label className="flex items-center gap-2 text-xs">Filter{' '}
              <select id="cnn-filter" name="cnn-filter" aria-label="Selected filter" value={selectedFilter} onChange={(event) => setFilter(Number(event.target.value))} className={fieldClass}>
                {Array.from({ length: settings.filters }, (_, index) => <option key={index} value={index}>{index + 1}</option>)}
              </select>
            </label>
          </div>
          <fieldset className="m-0 min-w-0 border-0 p-0 space-y-1 text-xs" aria-label="Window position">
            <div className="flex items-center gap-2">
              <Tooltip text={playing ? 'Pause window' : 'Play window'}>
                <button type="button" aria-label={playing ? 'Pause window' : 'Play window'} aria-pressed={playing}
                  onClick={() => setPlaying(!playing)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-blue-600 text-white hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500">
                  {playing ? <FaPause size={11} /> : <FaPlay size={11} />}
                </button>
              </Tooltip>
              <input id="cnn-window" type="range" aria-label="Window position" min={0} max={geo.windows - 1} step={1} value={position}
                aria-valuetext={`Window ${position + 1} of ${geo.windows}: row ${row + 1}, column ${column + 1}`}
                onChange={(event) => { setPlaying(false); setWindowPosition(Number(event.target.value)) }}
                className={`${rangeClass} !mt-0 min-w-0 flex-1`} />
              <span className="w-20 shrink-0 text-right font-mono text-gray-700 dark:text-gray-200" data-testid="cnn-window-readout">
                {position + 1} / {geo.windows}
              </span>
            </div>
            <p className="text-gray-500 dark:text-gray-400">
              Window at row {row + 1}, column {column + 1} of the {geo.featureSide}×{geo.featureSide} map. Sweeps left → right, then top → bottom, one step at a time.
            </p>
          </fieldset>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(90px,120px)_minmax(110px,140px)_minmax(0,1fr)]" data-tour="playground-visualization">
            <div>
              <h3 className="mb-1 text-xs font-semibold">Input window</h3>
              <div role="img" aria-label={`Input window at row ${row + 1}, column ${column + 1}, listed by row: ${patch.join(', ')}.`}
                data-testid="cnn-input-patch"
                className="grid grid-cols-3 gap-px overflow-hidden rounded border border-gray-300 bg-gray-300 dark:border-gray-600 dark:bg-gray-600">
                {patch.map((value, index) => <span key={index} className="bg-gray-50 px-1 py-2 text-center font-mono text-[10px] dark:bg-gray-900">{value}</span>)}
              </div>
            </div>
            <div>
              <h3 className="mb-1 text-xs font-semibold">Filter {selectedFilter + 1} weights</h3>
              <div role="img" aria-label={`Filter ${selectedFilter + 1} weights, listed by row: ${kernel.map((value) => value.toFixed(3)).join(', ')}.`} data-testid="cnn-kernel"
                className="grid grid-cols-3 gap-px overflow-hidden rounded border border-gray-300 bg-gray-300 dark:border-gray-600 dark:bg-gray-600">
                {kernel.map((value, index) => <span key={index} className="bg-gray-50 px-1 py-2 text-center font-mono text-[10px] dark:bg-gray-900">{fixed(value, 2)}</span>)}
              </div>
            </div>
            <div className="col-span-2 rounded border border-blue-200 bg-blue-50 p-2 text-xs dark:border-blue-900 dark:bg-blue-950/30 sm:col-span-1">
              <p className="font-semibold text-blue-900 dark:text-blue-200">Selected calculation</p>
              <p className="mt-1 font-mono" data-testid="cnn-convolution-equation">Σ(input × filter) {productSum.toFixed(3)} + bias {bias.toFixed(3)} = <strong>{result.convolution[selectedFilter][featureIndex].toFixed(3)}</strong></p>
              <p className="mt-1 font-mono">ReLU = max(0, value) = <strong>{result.activation[selectedFilter][featureIndex].toFixed(3)}</strong></p>
              <p className="mt-1 font-mono">2×2 max pool: [{poolValues.map((value) => value.toFixed(2)).join(', ')}] → <strong>{result.pooled[selectedFilter][poolIndex].toFixed(3)}</strong></p>
              <p className="mt-1 text-gray-600 dark:text-gray-400">Values come from the current model; displayed numbers are rounded.</p>
            </div>
            <p data-testid="cnn-architecture" className="col-span-2 text-xs text-gray-600 dark:text-gray-300 sm:col-span-3">{settings.padding ? '8×8 input + 1 px padding' : '8×8 input'} → 3×3 filter → {geo.featureSide}×{geo.featureSide} map → ReLU → 2×2 max pool → {geo.poolSide}×{geo.poolSide} → {classes.length} classes.</p>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div><h3 className="mb-1 text-xs font-semibold">Convolution {geo.featureSide}×{geo.featureSide}</h3><FeatureGrid values={result.convolution[selectedFilter]} side={geo.featureSide} selected={featureIndex} label="Convolution feature map" testId="cnn-convolution-map" /></div>
            <div><h3 className="mb-1 text-xs font-semibold">After ReLU {geo.featureSide}×{geo.featureSide}</h3><FeatureGrid values={result.activation[selectedFilter]} side={geo.featureSide} selected={featureIndex} label="ReLU feature map" testId="cnn-relu-map" /></div>
            <div><h3 className="mb-1 text-xs font-semibold">Max pool {geo.poolSide}×{geo.poolSide}</h3><FeatureGrid values={result.pooled[selectedFilter]} side={geo.poolSide} selected={poolIndex} label="Pooled feature map" testId="cnn-pool-map" /></div>
          </div>
          <p className="text-xs text-gray-600 dark:text-gray-300">Blue = positive, orange = negative, white = near zero. Colors are scaled separately for each map.</p>
        </section>

        <section id="cnn-prediction-panel" aria-labelledby="cnn-prediction-title"
          className={`${cardClass} ${scrollbarClass} min-h-0 space-y-2 overflow-y-auto p-3 pb-14 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 xl:pb-12 ${panel === 'prediction' ? 'block' : 'hidden'} xl:block`}>
          <h2 id="cnn-prediction-title" className="text-base font-bold">Prediction</h2>
          <p className="text-xs text-gray-600 dark:text-gray-300">
            {drawn ? <>Your drawing</> : <>Actual: <strong>{sample.family}</strong></>} &middot; Predicted: <strong data-testid="cnn-prediction">{classes[predictionIndex]}</strong>
          </p>
          {drawn && <output className="block text-[11px] text-gray-500 dark:text-gray-400">
            {drawnPredictionNote(blankDrawing, state.epoch, (result.probabilities[predictionIndex] * 100).toFixed(1))}
          </output>}
          <ol className="space-y-1" aria-label="Class probabilities">
            {classes.map((name, index) => (
              <li key={name}>
                <div className="flex justify-between gap-2 text-xs"><span className={name === sample.family ? 'font-semibold' : ''}>{name}</span><span className="font-mono">{(result.probabilities[index] * 100).toFixed(1)}%</span></div>
                <div className="mt-0.5 h-1.5 rounded bg-gray-200 dark:bg-gray-700"><div className="h-full rounded bg-blue-600" style={{ width: `${result.probabilities[index] * 100}%` }} /></div>
              </li>
            ))}
          </ol>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded bg-gray-50 p-2 dark:bg-gray-900"><span className="block text-gray-500 dark:text-gray-400">Train accuracy ({dataset.train.length})</span><strong>{(state.trainAccuracy * 100).toFixed(1)}%</strong></div>
            <div className="rounded bg-gray-50 p-2 dark:bg-gray-900"><span className="block text-gray-500 dark:text-gray-400">Test accuracy ({dataset.test.length})</span><strong data-testid="cnn-test-accuracy">{(state.testAccuracy * 100).toFixed(1)}%</strong></div>
          </div>
          <LossChart state={state} />
          <p className="text-xs text-gray-600 dark:text-gray-300">Trainable parameters: <strong>{engine.parameterCount()}</strong></p>
          <p className="border-t border-gray-200 pt-2 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">{dataset.kind === 'digits'
            ? 'Real 8×8 handwritten-digit scans (all 1,797 from the source set). Held-out scans are different pictures, but accuracy is still not general vision performance.'
            : 'Toy variants share six shapes; accuracy varies by settings and is not general vision performance.'}</p>
        </section>
      </main>
    </div>
  )
}

export function CNNPlayground() {
  const settings = useCNNPlayground()
  const [showExplanation, setShowExplanation] = useState(false)
  const [relatedOpen, setRelatedOpen] = useState(false)
  const dataset = useMemo(() => createCNNDataset(settings.datasetKind, settings.seed, settings.noisePercent / 100),
    [settings.datasetKind, settings.seed, settings.noisePercent])
  const modelKey = `${settings.datasetKind}:${settings.filters}:${settings.noisePercent}:${settings.learningRate}:${settings.seed}:${settings.padding}`

  return (
    <div className="h-screen overflow-hidden bg-gray-50 p-2 text-gray-900 dark:bg-gray-900 dark:text-gray-100 sm:p-4">
      <div className="flex h-full flex-col">
        <PlaygroundHeader title="CNN Playground" onOpenTheory={() => setShowExplanation(true)}><ShareButton /></PlaygroundHeader>
        <p className="mb-2 hidden text-sm text-gray-600 dark:text-gray-300 sm:block [@media(max-height:500px)]:hidden">Train a small convolutional network and inspect how filters transform an image.</p>
        {settings.isReady
          ? <Workspace modelKey={modelKey} settings={settings} dataset={dataset} />
          : <output className="block text-sm text-gray-600 dark:text-gray-300">Preparing the CNN...</output>}
        <div className="fixed bottom-0 right-4 z-50 w-96 max-w-[calc(100vw-2rem)]">
          <div className={`${cardClass} rounded-b-none shadow-2xl`}>
            <button type="button" aria-label="Toggle related algorithms" aria-expanded={relatedOpen} aria-controls="cnn-related-algorithms"
              onClick={() => setRelatedOpen(!relatedOpen)} data-tour="playground-related"
              className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 dark:hover:bg-gray-700">
              <span className="text-sm font-semibold">Related Algorithms</span><span aria-hidden="true">{relatedOpen ? '−' : '+'}</span>
            </button>
            {relatedOpen && <div id="cnn-related-algorithms" className={`${scrollbarClass} max-h-[60vh] overflow-y-auto border-t border-gray-200 px-4 pb-4 pt-2 dark:border-gray-700`}>
              <RelatedAlgorithms route="cnn-playground" type="ml" compact />
            </div>}
          </div>
        </div>
      </div>
      <TheoryModal isOpen={showExplanation} onClose={() => setShowExplanation(false)}
        theoryFile="/theory/ml/cnn-playground.md" title="Understanding CNNs" />
    </div>
  )
}
