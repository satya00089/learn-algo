'use client'

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FaFastForward, FaPause, FaPlay, FaRedo, FaStepForward } from 'react-icons/fa'
import { PlaygroundHeader } from '@/components/PlaygroundHeader'
import { RelatedAlgorithms } from '@/components/RelatedAlgorithms'
import { TheoryModal } from '@/components/TheoryModal'
import { ShareButton, Tooltip } from '@/core/controls'
import {
  AUTOENCODER_PIXELS,
  AUTOENCODER_SIDE,
  createAutoencoderDataset,
  type AutoencoderDataset,
  type AutoencoderSample,
} from '../data/autoencoderDataset'
import {
  AutoencoderEngine,
  type AutoencoderConfig,
  type AutoencoderSnapshot,
  type AutoencoderState,
} from '../engines/AutoencoderEngine'
import { AUTOENCODER_RATES, useAutoencoderPlayground } from '../hooks/useAutoencoderPlayground'
import type { AutoencoderWorkerRequest, AutoencoderWorkerResponse } from '../workers/autoencoderWorker'

const MAX_EPOCHS = 500
const cardClass = 'rounded-lg border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800'
const fieldClass = 'rounded border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900 [color-scheme:light] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 dark:[color-scheme:dark] [@media(pointer:coarse)]:min-h-11'
const rangeClass = 'themed-range nn-range mt-1 h-2 w-full cursor-pointer rounded-lg bg-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-gray-700'
const scrollbarClass = '[scrollbar-width:thin] [scrollbar-color:#9ca3af_#e5e7eb] dark:[scrollbar-color:#4b5563_#1f2937] [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-gray-200 dark:[&::-webkit-scrollbar-track]:bg-gray-800 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-gray-400 dark:[&::-webkit-scrollbar-thumb]:bg-gray-600'
const iconButtonClass = 'inline-flex h-8 w-8 items-center justify-center rounded border border-gray-300 text-gray-700 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700'

type Settings = ReturnType<typeof useAutoencoderPlayground>
type Panel = 'data' | 'code' | 'output'

function PixelGrid({ pixels, label, testId }: { pixels: number[]; label: string; testId: string }) {
  const rows = Array.from({ length: AUTOENCODER_SIDE }, (_, row) =>
    pixels.slice(row * AUTOENCODER_SIDE, (row + 1) * AUTOENCODER_SIDE).map((value) => value >= 0.5 ? '1' : '0').join(''))
  return (
    <div role="img" aria-label={`${label}, 8 by 8. Rows, with 1 for bright and 0 for dark: ${rows.join(', ')}.`}
      data-testid={testId}
      className="grid aspect-square w-full grid-cols-8 gap-px overflow-hidden rounded border border-gray-400 bg-gray-600 p-px dark:border-gray-500">
      {pixels.map((value, index) => {
        const shade = Math.round(value * 255)
        return <span key={index} aria-hidden="true" style={{ backgroundColor: `rgb(${shade}, ${shade}, ${shade})` }} />
      })}
    </div>
  )
}

function LatentPlot({ engine, dataset, selected, encoded, edited }: {
  engine: AutoencoderEngine
  dataset: AutoencoderDataset
  selected: AutoencoderSample
  encoded: number[]
  edited: number[] | null
}) {
  const points = [...dataset.train, ...dataset.test].map((sample) => ({
    sample,
    code: sample.id === selected.id ? encoded : engine.encode(sample.input),
  }))
  const x = (value: number) => 20 + (value + 1) * 100
  const y = (value: number) => 140 - (value + 1) * 60
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="text-sm font-semibold">Latent view</h3>
        <span className="text-[11px] text-gray-500 dark:text-gray-400">First 2 of {encoded.length} units</span>
      </div>
      <svg viewBox="0 0 240 160" role="img"
        aria-label={`First two bottleneck values for ${dataset.train.length} training and ${dataset.test.length} held-out images. Selected image: ${selected.label}.`}
        className="mt-1 h-32 w-full rounded border border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-900/50">
        <line x1="20" y1="80" x2="220" y2="80" stroke="#9ca3af" strokeWidth="0.7" />
        <line x1="120" y1="20" x2="120" y2="140" stroke="#9ca3af" strokeWidth="0.7" />
        {points.map(({ sample, code }) => (
          <circle key={sample.id} data-sample-id={sample.id}
            cx={x(code[0])} cy={y(code[1])} r={sample.id === selected.id ? 4.5 : 2.8}
            fill={sample.split === 'train' ? '#2563eb' : '#f97316'}
            stroke={sample.id === selected.id ? 'currentColor' : 'none'} strokeWidth="1.5" className="text-gray-900 dark:text-white" />
        ))}
        {edited && <circle cx={x(edited[0])} cy={y(edited[1])} r="6" fill="none" stroke="#a855f7" strokeWidth="2" />}
        <text x="220" y="154" textAnchor="end" fontSize="8" fill="#6b7280">code 1</text>
        <text x="4" y="20" fontSize="8" fill="#6b7280">code 2</text>
      </svg>
      <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400"><span className="text-blue-600">●</span> Train <span className="ml-1 text-orange-500">●</span> Held-out &middot; outlined point = selected{edited ? '; purple ring = edited code' : ''}</p>
    </div>
  )
}

function LossChart({ state }: { state: AutoencoderState }) {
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
        aria-label={`Training MSE ${state.trainLoss.toFixed(4)}, test MSE ${state.testLoss.toFixed(4)} at epoch ${state.epoch}`}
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
        <div className="rounded bg-gray-50 p-2 dark:bg-gray-900"><span className="block text-gray-500 dark:text-gray-400">Train MSE</span><strong>{state.trainLoss.toFixed(4)}</strong></div>
        <div className="rounded bg-gray-50 p-2 dark:bg-gray-900"><span className="block text-gray-500 dark:text-gray-400">Test MSE</span><strong>{state.testLoss.toFixed(4)}</strong></div>
      </div>
      <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">Mean squared error per pixel; lower is better.</p>
    </div>
  )
}

function Workspace({ settings, dataset, modelKey }: {
  settings: Settings
  dataset: AutoencoderDataset
  modelKey: string
}) {
  const config = useMemo<AutoencoderConfig>(() => ({
    train: dataset.train,
    test: dataset.test,
    latentSize: settings.latentSize,
    learningRate: settings.learningRate,
    seed: settings.seed,
    batchSize: 8,
    maxEpochs: MAX_EPOCHS,
  }), [dataset, settings.latentSize, settings.learningRate, settings.seed])
  const [snapshot, setSnapshot] = useState<AutoencoderSnapshot>(() => new AutoencoderEngine(config).createSnapshot())
  const [currentModelKey, setCurrentModelKey] = useState(modelKey)
  const [sampleId, setSampleId] = useState(dataset.test[0].id)
  const [edited, setEdited] = useState<number[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel>('code')
  const workerRef = useRef<Worker | null>(null)
  if (currentModelKey !== modelKey) {
    setCurrentModelKey(modelKey)
    setSnapshot(new AutoencoderEngine(config).createSnapshot())
    setEdited(null)
    setBusy(false)
    setError(null)
  }
  const engine = useMemo(() => AutoencoderEngine.fromSnapshot(snapshot), [snapshot])
  const samples = [...dataset.test, ...dataset.train]
  const sample = samples.find((item) => item.id === sampleId) ?? dataset.test[0]
  const encoded = engine.encode(sample.input)
  const code = edited ?? encoded
  const reconstruction = engine.decode(code)
  const reconstructionLoss = reconstruction.reduce((sum, value, index) =>
    sum + (value - sample.clean[index]) ** 2, 0) / AUTOENCODER_PIXELS
  const state = snapshot.state

  useLayoutEffect(() => () => {
    workerRef.current?.terminate()
    workerRef.current = null
  }, [modelKey])

  const stop = () => {
    workerRef.current?.terminate()
    workerRef.current = null
    setBusy(false)
  }

  const start = (mode: AutoencoderWorkerRequest['mode']) => {
    if (workerRef.current || state.epoch >= MAX_EPOCHS) return
    setError(null)
    setEdited(null)
    try {
      const worker = new Worker(new URL('../workers/autoencoderWorker.ts', import.meta.url))
      workerRef.current = worker
      setBusy(true)
      worker.onmessage = (event: MessageEvent<AutoencoderWorkerResponse>) => {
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
      const request: AutoencoderWorkerRequest = { type: 'start', mode, snapshot }
      worker.postMessage(request)
    } catch (workerError) {
      stop()
      setError(workerError instanceof Error ? workerError.message : 'Could not start training.')
    }
  }

  const reset = () => {
    stop()
    setSnapshot(new AutoencoderEngine(config).createSnapshot())
    setEdited(null)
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
            <Tooltip text="Reset autoencoder"><button type="button" aria-label="Reset autoencoder" onClick={reset} className={iconButtonClass}><FaRedo size={12} /></button></Tooltip>
          </div>
          <div className="h-6 w-px bg-gray-300 dark:bg-gray-600" />
          <div className="text-sm"><span className="text-xs text-gray-500 dark:text-gray-400">Epoch </span><strong data-testid="autoencoder-epoch">{state.epoch}</strong><span className="text-xs text-gray-500 dark:text-gray-400"> / {MAX_EPOCHS}</span></div>
          <span role="status" className="rounded bg-gray-100 px-2 py-1 text-xs text-gray-700 dark:bg-gray-700 dark:text-gray-200">
            {busy ? 'Training' : state.epoch === 0 ? 'Untrained' : state.epoch >= MAX_EPOCHS ? 'Epoch limit reached' : 'Paused'}
          </span>
          <span className="text-xs text-gray-500 dark:text-gray-400">Train the model to reconstruct clean shapes from noisy pixels.</span>
        </div>
        {error && <p role="alert" className="mt-2 rounded bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">{error}</p>}
      </div>

      <nav aria-label="Playground sections" className="mb-2 flex shrink-0 gap-1 xl:hidden">
        {(['data', 'code', 'output'] as const).map((name) => (
          <button key={name} type="button" aria-controls={`autoencoder-${name}-panel`} aria-pressed={panel === name}
            onClick={() => setPanel(name)}
            className={`flex-1 rounded px-2 py-1.5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${panel === name ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 dark:bg-gray-800 dark:text-gray-200'}`}>
            {name === 'data' ? 'Data' : name === 'code' ? 'Bottleneck' : 'Output'}
          </button>
        ))}
      </nav>

      <main className="mb-8 grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-3 overflow-hidden xl:mb-0 xl:grid-cols-[minmax(220px,265px)_minmax(0,1fr)_minmax(280px,350px)]">
        <section id="autoencoder-data-panel" aria-labelledby="autoencoder-data-title" data-tour="playground-parameters" tabIndex={0}
          className={`${cardClass} ${scrollbarClass} min-h-0 space-y-2 overflow-y-auto p-3 pb-14 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 xl:pb-3 ${panel === 'data' ? 'block' : 'hidden'} xl:block`}>
          <h2 id="autoencoder-data-title" className="text-base font-bold">Data &amp; settings</h2>
          <label htmlFor="autoencoder-sample" className="block text-xs font-semibold">Selected image</label>
          <select id="autoencoder-sample" value={sample.id} onChange={(event) => { setSampleId(event.target.value); setEdited(null) }}
            className={`${fieldClass} w-full cursor-pointer`}>
            {(['test', 'train'] as const).map((split) => (
              <optgroup key={split} label={split === 'test' ? 'Held-out variants' : 'Training variants'}>
                {dataset[split].map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </optgroup>
            ))}
          </select>
          <p className="text-xs text-gray-600 dark:text-gray-300">{sample.split === 'test' ? 'Held-out' : 'Training'} image &middot; {sample.family}</p>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">{dataset.train.length} training / {dataset.test.length} held-out variants</p>
          <div className="grid grid-cols-2 gap-2">
            <div><p className="mb-1 text-xs font-semibold">Clean target</p><PixelGrid pixels={sample.clean} label={`Clean ${sample.label}`} testId="autoencoder-clean" /></div>
            <div><p className="mb-1 text-xs font-semibold">Noisy input</p><PixelGrid pixels={sample.input} label={`Noisy ${sample.label}`} testId="autoencoder-input" /></div>
          </div>
          <div className="border-t border-gray-200 pt-2 dark:border-gray-700">
            <label htmlFor="autoencoder-noise" className="flex justify-between gap-2 text-xs font-semibold"><span>Noise (pixel flips)</span><span>{settings.noisePercent}%</span></label>
            <input id="autoencoder-noise" type="range" min={0} max={30} step={5} value={settings.noisePercent} disabled={busy}
              aria-valuetext={`${settings.noisePercent}% pixel flip probability`}
              onChange={(event) => settings.setNoisePercent(Number(event.target.value))} className={rangeClass} />
          </div>
          <div>
            <label htmlFor="autoencoder-units" className="flex justify-between gap-2 text-xs font-semibold"><span>Bottleneck units</span><span>{settings.latentSize}</span></label>
            <input id="autoencoder-units" type="range" min={2} max={6} step={1} value={settings.latentSize} disabled={busy}
              onChange={(event) => settings.setLatentSize(Number(event.target.value))} className={rangeClass} />
          </div>
          <div>
            <label htmlFor="autoencoder-rate" className="block text-xs font-semibold">Learning rate</label>
            <select id="autoencoder-rate" value={settings.learningRate} disabled={busy}
              onChange={(event) => settings.setLearningRate(Number(event.target.value))}
              className={`${fieldClass} mt-1 w-full cursor-pointer`}>
              {AUTOENCODER_RATES.map((rate) => <option key={rate} value={rate}>{rate}</option>)}
            </select>
          </div>
          <div className="flex items-center justify-between gap-2">
            <button type="button" disabled={busy} onClick={() => settings.setSeed((settings.seed + 1) >>> 0)}
              className="rounded border border-gray-300 px-2 py-1.5 text-xs font-semibold hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-700">Regenerate data</button>
            <span className="text-xs text-gray-500 dark:text-gray-400">Seed: {settings.seed}</span>
          </div>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">Settings reset training. Shared links include settings and seed, not trained weights or code edits.</p>
        </section>

        <section id="autoencoder-code-panel" aria-labelledby="autoencoder-code-title" tabIndex={0}
          className={`${cardClass} ${scrollbarClass} min-h-0 space-y-3 overflow-y-auto p-3 pb-14 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 xl:pb-3 ${panel === 'code' ? 'block' : 'hidden'} xl:block`}>
          <div data-tour="playground-visualization">
            <h2 id="autoencoder-code-title" className="text-base font-bold">Inside the autoencoder</h2>
            <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">The encoder compresses pixels into a small code; the decoder rebuilds the image.</p>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-1 text-center text-xs">
              <span className="rounded border border-gray-300 px-2 py-1 dark:border-gray-600">64 pixels</span>
              <span aria-hidden="true">→</span>
              <span className="rounded border border-blue-300 bg-blue-50 px-2 py-1 dark:border-blue-900 dark:bg-blue-950/30">Encoder: 16</span>
              <span aria-hidden="true">→</span>
              <span className="rounded bg-blue-600 px-2 py-1 font-semibold text-white">{settings.latentSize} code values</span>
              <span aria-hidden="true">→</span>
              <span className="rounded border border-orange-300 bg-orange-50 px-2 py-1 dark:border-orange-900 dark:bg-orange-950/30">Decoder: 16</span>
              <span aria-hidden="true">→</span>
              <span className="rounded border border-gray-300 px-2 py-1 dark:border-gray-600">64 pixels</span>
            </div>
          </div>
          <div className="rounded border border-gray-200 bg-gray-50 p-2 dark:border-gray-700 dark:bg-gray-900/50">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Bottleneck values</h3>
              <button type="button" disabled={!edited} onClick={() => setEdited(null)}
                className="rounded border border-gray-300 px-2 py-1 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-40 dark:border-gray-600">Use encoded values</button>
            </div>
            <div className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
              {code.map((value, index) => (
                <div key={index}>
                  <label htmlFor={`autoencoder-code-${index}`} className="flex justify-between gap-2 text-xs">
                    <span>Code {index + 1}</span><span className="font-mono">{value.toFixed(2)}</span>
                  </label>
                  <input id={`autoencoder-code-${index}`} type="range" min={-1} max={1} step={0.01}
                    value={Number(value.toFixed(2))} disabled={busy}
                    aria-label={`Code ${index + 1}`} aria-valuetext={value.toFixed(2)}
                    onChange={(event) => {
                      const next = [...code]
                      next[index] = Number(event.target.value)
                      setEdited(next)
                    }} className={rangeClass} />
                </div>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">{edited ? 'Edited code: the decoder is showing your values.' : 'Move a value to explore the decoder.'} Training always uses the encoded input.</p>
          </div>
          <LatentPlot engine={engine} dataset={dataset} selected={sample} encoded={encoded} edited={edited} />
          <p className="text-xs text-gray-600 dark:text-gray-300">Each point is an image encoded by the current model. A two-dimensional view cannot show all dimensions when the code has more than two units.</p>
        </section>

        <section id="autoencoder-output-panel" aria-labelledby="autoencoder-output-title" tabIndex={0}
          className={`${cardClass} ${scrollbarClass} min-h-0 space-y-2 overflow-y-auto p-3 pb-14 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 xl:pb-12 ${panel === 'output' ? 'block' : 'hidden'} xl:block`}>
          <div className="flex items-center justify-between gap-2">
            <h2 id="autoencoder-output-title" className="text-base font-bold">Reconstruction</h2>
            <span className="text-xs text-gray-500 dark:text-gray-400">{edited ? 'Edited code' : 'Encoded input'}</span>
          </div>
          <div className="mx-auto w-full max-w-36"><PixelGrid pixels={reconstruction} label={`Reconstruction of ${sample.label}`} testId="autoencoder-reconstruction" /></div>
          <div className="rounded bg-gray-50 p-2 text-xs dark:bg-gray-900">
            <span className="text-gray-500 dark:text-gray-400">Selected image MSE: </span>
            <strong data-testid="autoencoder-sample-loss">{reconstructionLoss.toFixed(4)}</strong>
          </div>
          <p className="text-xs text-gray-600 dark:text-gray-300">White = 1, black = 0; gray shows the decoder&apos;s continuous output.</p>
          <LossChart state={state} />
          <p className="text-xs text-gray-600 dark:text-gray-300">Trainable parameters: <strong>{engine.parameterCount()}</strong></p>
          <p className="border-t border-gray-200 pt-2 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">Held-out images are different variants of the same six toy shapes, not a test of general image understanding.</p>
        </section>
      </main>
    </div>
  )
}

export function AutoencoderPlayground() {
  const settings = useAutoencoderPlayground()
  const [showExplanation, setShowExplanation] = useState(false)
  const [relatedOpen, setRelatedOpen] = useState(false)
  const dataset = useMemo(() => createAutoencoderDataset(settings.seed, settings.noisePercent / 100), [settings.seed, settings.noisePercent])
  const modelKey = `${settings.latentSize}:${settings.noisePercent}:${settings.learningRate}:${settings.seed}`

  return (
    <div className="h-screen overflow-hidden bg-gray-50 p-2 text-gray-900 dark:bg-gray-900 dark:text-gray-100 sm:p-4">
      <div className="flex h-full flex-col">
        <PlaygroundHeader title="Autoencoder Playground" onOpenTheory={() => setShowExplanation(true)}><ShareButton /></PlaygroundHeader>
        <p className="mb-2 hidden text-sm text-gray-600 dark:text-gray-300 sm:block [@media(max-height:500px)]:hidden">Compress noisy images into a small code and watch the decoder rebuild them.</p>
        {settings.isReady
          ? <Workspace modelKey={modelKey} settings={settings} dataset={dataset} />
          : <p role="status" className="text-sm text-gray-600 dark:text-gray-300">Preparing the autoencoder...</p>}
        <div className="fixed bottom-0 right-4 z-50 w-96 max-w-[calc(100vw-2rem)]">
          <div className={`${cardClass} rounded-b-none shadow-2xl`}>
            <button type="button" aria-label="Toggle related algorithms" aria-expanded={relatedOpen} aria-controls="autoencoder-related-algorithms"
              onClick={() => setRelatedOpen(!relatedOpen)} data-tour="playground-related"
              className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 dark:hover:bg-gray-700">
              <span className="text-sm font-semibold">Related Algorithms</span><span aria-hidden="true">{relatedOpen ? '−' : '+'}</span>
            </button>
            {relatedOpen && <div id="autoencoder-related-algorithms" className={`${scrollbarClass} max-h-[60vh] overflow-y-auto border-t border-gray-200 px-4 pb-4 pt-2 dark:border-gray-700`}>
              <RelatedAlgorithms route="autoencoder-playground" type="ml" compact />
            </div>}
          </div>
        </div>
      </div>
      <TheoryModal isOpen={showExplanation} onClose={() => setShowExplanation(false)}
        theoryFile="/theory/ml/autoencoder-playground.md" title="Understanding Autoencoders" />
    </div>
  )
}
