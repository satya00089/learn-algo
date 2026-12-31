'use client'

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FaFastForward, FaPause, FaPlay, FaRedo, FaStepForward } from 'react-icons/fa'
import { PlaygroundHeader } from '@/components/PlaygroundHeader'
import { RelatedAlgorithms } from '@/components/RelatedAlgorithms'
import { TheoryModal } from '@/components/TheoryModal'
import { ShareButton, Tooltip } from '@/core/controls'
import {
  createTextCorpus,
  encodeSentence,
  encodeText,
  MAX_PROMPT_TOKENS,
  tokenizeText,
  type TextCorpus,
} from '../data/lstmTextDataset'
import {
  TextSequenceEngine,
  type SequenceFrame,
  type TextSequenceConfig,
  type TextSequenceSnapshot,
  type TextSequenceState,
} from '../engines/TextSequenceEngine'
import { LSTM_LEARNING_RATES, useLSTMPlayground } from '../hooks/useLSTMPlayground'
import type { TextSequenceWorkerRequest, TextSequenceWorkerResponse } from '../workers/textSequenceWorker'

const MAX_EPOCHS = 200
const cardClass = 'rounded-lg border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800'
const fieldClass = 'rounded border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900 [color-scheme:light] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 dark:[color-scheme:dark] [@media(pointer:coarse)]:min-h-11'
const rangeClass = 'themed-range nn-range mt-1 h-2 w-full cursor-pointer rounded-lg bg-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-gray-700'
const checkboxClass = 'h-4 w-4 cursor-pointer rounded accent-blue-600 [color-scheme:light] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50 dark:[color-scheme:dark]'
const scrollbarClass = '[scrollbar-width:thin] [scrollbar-color:#9ca3af_#e5e7eb] dark:[scrollbar-color:#4b5563_#1f2937] [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-gray-200 dark:[&::-webkit-scrollbar-track]:bg-gray-800 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-gray-400 dark:[&::-webkit-scrollbar-thumb]:bg-gray-600'
const iconButtonClass = 'inline-flex h-8 w-8 items-center justify-center rounded border border-gray-300 text-gray-700 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700'

type Settings = ReturnType<typeof useLSTMPlayground>
type Panel = 'text' | 'cell' | 'prediction'

function Gate({ name, description, value, candidate = false }: {
  name: string
  description: string
  value: number
  candidate?: boolean
}) {
  const min = candidate ? -1 : 0
  const percentage = Math.max(0, Math.min(100, (value - min) / (1 - min) * 100))
  return (
    <div className="rounded border border-gray-200 bg-gray-50 p-2 dark:border-gray-700 dark:bg-gray-900/50">
      <div className="flex items-center justify-between gap-1 text-xs">
        <strong>{name}</strong><span className="font-mono">{value.toFixed(3)}</span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded bg-gray-200 dark:bg-gray-700"
        role="meter" aria-label={`${name} value`} aria-valuemin={min} aria-valuemax={1} aria-valuenow={Number(value.toFixed(3))}>
        <div className={`h-full rounded ${candidate ? 'bg-orange-500' : 'bg-blue-600'}`} style={{ width: `${percentage}%` }} />
      </div>
      <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">{description}</p>
    </div>
  )
}

function CellInspector({ frame, unit }: { frame: SequenceFrame; unit: number }) {
  const forget = frame.forget[unit]
  const input = frame.input[unit]
  const candidate = frame.candidate[unit]
  const output = frame.outputGate[unit]
  return (
    <div className="space-y-2" data-tour="playground-visualization">
      <div className="grid grid-cols-2 gap-2">
        <Gate name="Forget gate" description="Keep previous memory" value={forget} />
        <Gate name="Input gate" description="Write new information" value={input} />
        <Gate name="Candidate" description="Possible new information" value={candidate} candidate />
        <Gate name="Output gate" description="Expose current memory" value={output} />
      </div>
      <div className="rounded border border-blue-200 bg-blue-50 p-2 text-xs dark:border-blue-900 dark:bg-blue-950/30">
        <p className="font-semibold text-blue-900 dark:text-blue-200">Memory update</p>
        <p className="mt-1 font-mono" data-testid="lstm-cell-equation">
          c(t) = {forget.toFixed(3)} &times; {frame.previousCell[unit].toFixed(3)} + {input.toFixed(3)} &times; {candidate.toFixed(3)} = <strong>{frame.cell[unit].toFixed(3)}</strong>
        </p>
        <p className="mt-1 font-mono">
          h(t) = {output.toFixed(3)} &times; tanh({frame.cell[unit].toFixed(3)}) = <strong>{frame.hidden[unit].toFixed(3)}</strong>
        </p>
        <p className="mt-1 text-gray-600 dark:text-gray-400">Values are calculated by the current model; rounded numbers may not add exactly.</p>
      </div>
    </div>
  )
}

function LossChart({ state, rnn }: { state: TextSequenceState; rnn: TextSequenceState | null }) {
  const histories = [state.trainHistory, state.testHistory, ...(rnn ? [rnn.testHistory] : [])]
  const max = Math.max(0.01, ...histories.flat())
  const points = (values: number[]) => values.map((value, index) => {
    const x = 8 + index / Math.max(1, values.length - 1) * 284
    const y = 8 + (1 - value / max) * 72
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
  return (
    <div data-tour="playground-insights" className="border-t border-gray-200 pt-2 dark:border-gray-700">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="text-sm font-semibold">Loss over epochs</h3>
        <span className="text-[11px] text-gray-500 dark:text-gray-400">
          <span className="text-blue-600">━</span> Train <span className="ml-1 text-orange-500">━</span> Test
          {rnn && <><span className="ml-1 text-gray-500">╌</span> RNN test</>}
        </span>
      </div>
      <svg viewBox="0 0 300 88" role="img"
        aria-label={`LSTM training loss ${state.trainLoss.toFixed(3)}, test loss ${state.testLoss.toFixed(3)} at epoch ${state.epoch}`}
        className="mt-1 h-16 w-full">
        <line x1="8" y1="80" x2="292" y2="80" stroke="#9ca3af" strokeWidth="1" />
        <polyline points={points(state.trainHistory)} fill="none" stroke="#2563eb" strokeWidth="2" />
        <polyline points={points(state.testHistory)} fill="none" stroke="#f97316" strokeWidth="2" />
        {state.epoch === 0 && <>
          <circle cx="8" cy={8 + (1 - state.trainLoss / max) * 72} r="2" fill="#2563eb" />
          <circle cx="8" cy={8 + (1 - state.testLoss / max) * 72} r="2" fill="#f97316" />
        </>}
        {rnn && <polyline points={points(rnn.testHistory)} fill="none" stroke="#6b7280" strokeWidth="2" strokeDasharray="4 3" />}
      </svg>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded bg-gray-50 p-2 dark:bg-gray-900"><span className="block text-gray-500 dark:text-gray-400">Train loss</span><strong>{state.trainLoss.toFixed(3)}</strong></div>
        <div className="rounded bg-gray-50 p-2 dark:bg-gray-900"><span className="block text-gray-500 dark:text-gray-400">Test loss</span><strong>{state.testLoss.toFixed(3)}</strong></div>
      </div>
      <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">Cross-entropy per next token; lower is better. Test sentences are never used for training.</p>
    </div>
  )
}

function Workspace({ settings, corpus, prompt, setPrompt, modelKey }: {
  settings: Settings
  corpus: TextCorpus
  prompt: string
  setPrompt: (value: string) => void
  modelKey: string
}) {
  const config = useMemo<TextSequenceConfig>(() => ({
    model: 'lstm',
    vocabulary: corpus.vocabulary,
    train: corpus.train.map((sentence) => encodeSentence(sentence, corpus.vocabulary)),
    test: corpus.test.map((sentence) => encodeSentence(sentence, corpus.vocabulary)),
    hiddenSize: settings.hiddenSize,
    learningRate: settings.learningRate,
    seed: settings.seed,
    batchSize: 8,
    maxEpochs: MAX_EPOCHS,
  }), [corpus, settings.hiddenSize, settings.learningRate, settings.seed])
  const [snapshot, setSnapshot] = useState(() => new TextSequenceEngine(config).createSnapshot())
  const [rnnSnapshot, setRnnSnapshot] = useState<TextSequenceSnapshot | null>(() =>
    settings.compare ? new TextSequenceEngine({ ...config, model: 'rnn' }).createSnapshot() : null
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel>('cell')
  const [selectedStep, setSelectedStep] = useState<number | null>(null)
  const [exampleTarget, setExampleTarget] = useState<{ word: string; split: 'train' | 'test' } | null>(null)
  const [unit, setUnit] = useState(0)
  const [currentModelKey, setCurrentModelKey] = useState(modelKey)
  const workerRef = useRef<Worker | null>(null)
  if (currentModelKey !== modelKey) {
    setCurrentModelKey(modelKey)
    setSnapshot(new TextSequenceEngine(config).createSnapshot())
    setRnnSnapshot(settings.compare ? new TextSequenceEngine({ ...config, model: 'rnn' }).createSnapshot() : null)
    setBusy(false)
    setError(null)
    setExampleTarget(null)
    setUnit(0)
  }
  const engine = useMemo(() => TextSequenceEngine.fromSnapshot(snapshot), [snapshot])
  const rnnEngine = useMemo(() => rnnSnapshot ? TextSequenceEngine.fromSnapshot(rnnSnapshot) : null, [rnnSnapshot])
  const words = useMemo(() => tokenizeText(prompt), [prompt])
  const visibleWords = words.slice(-MAX_PROMPT_TOKENS)
  const tokens = [0, ...encodeText(visibleWords.join(' '), corpus.vocabulary)]
  const frames = engine.forward(tokens)
  const index = Math.min(selectedStep ?? frames.length - 1, frames.length - 1)
  const frame = frames[index]
  const rnnFrame = rnnEngine?.forward(tokens)[index]
  const observedNext = index < visibleWords.length ? visibleWords[index] : exampleTarget?.word
  const unknownWords = visibleWords.filter((word) => !corpus.vocabulary.includes(word))
  const state = snapshot.state
  const rnnState = rnnSnapshot?.state ?? null
  const predictions = frame.probabilities
    .map((probability, wordIndex) => ({ wordIndex, probability }))
    .filter((entry) => entry.wordIndex !== 0)
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 5)

  useLayoutEffect(() => () => {
    workerRef.current?.terminate()
    workerRef.current = null
  }, [modelKey])

  const stop = () => {
    workerRef.current?.terminate()
    workerRef.current = null
    setBusy(false)
  }

  const start = (mode: TextSequenceWorkerRequest['mode']) => {
    if (workerRef.current || state.epoch >= MAX_EPOCHS) return
    setError(null)
    try {
      const worker = new Worker(new URL('../workers/textSequenceWorker.ts', import.meta.url))
      workerRef.current = worker
      setBusy(true)
      worker.onmessage = (event: MessageEvent<TextSequenceWorkerResponse>) => {
        if (workerRef.current !== worker) return
        if (event.data.type === 'error') {
          setError(event.data.error)
          stop()
          return
        }
        setSnapshot(event.data.lstm)
        setRnnSnapshot(event.data.rnn)
        if (event.data.type === 'done') stop()
      }
      worker.onerror = (event) => {
        if (workerRef.current !== worker) return
        setError(event.message || 'The training worker failed.')
        stop()
      }
      const request: TextSequenceWorkerRequest = { type: 'start', mode, lstm: snapshot, rnn: rnnSnapshot }
      worker.postMessage(request)
    } catch (workerError) {
      stop()
      setError(workerError instanceof Error ? workerError.message : 'Could not start training.')
    }
  }

  const reset = () => {
    stop()
    setSnapshot(new TextSequenceEngine(config).createSnapshot())
    setRnnSnapshot(settings.compare ? new TextSequenceEngine({ ...config, model: 'rnn' }).createSnapshot() : null)
    setError(null)
  }

  const updatePrompt = (value: string) => {
    setPrompt(value)
    setSelectedStep(null)
    setExampleTarget(null)
  }

  const chooseExample = (value: string) => {
    const [rawSplit, rawIndex] = value.split(':')
    const split = rawSplit === 'test' ? 'test' : 'train'
    const examples = corpus[split]
    const sentence = examples[Number(rawIndex)]
    if (sentence) {
      const parts = sentence.split(' ')
      setPrompt(parts.slice(0, -1).join(' '))
      setSelectedStep(null)
      setExampleTarget({ word: parts[parts.length - 1], split })
    }
  }

  const labelWord = (wordIndex: number) => {
    if (wordIndex === 1) return 'End of sentence'
    if (wordIndex === 2) return 'Unknown word'
    return corpus.vocabulary[wordIndex]
  }
  const rnnTop = rnnFrame
    ? rnnFrame.probabilities.reduce((best, value, wordIndex, probabilities) =>
      wordIndex > 0 && value > probabilities[best] ? wordIndex : best, 1)
    : null

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-clarity-mask="true">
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
            <Tooltip text="Reset models"><button type="button" aria-label="Reset models" onClick={reset} className={iconButtonClass}><FaRedo size={12} /></button></Tooltip>
          </div>
          <div className="h-6 w-px bg-gray-300 dark:bg-gray-600" />
          <div className="text-sm"><span className="text-xs text-gray-500 dark:text-gray-400">Epoch </span><strong data-testid="lstm-epoch">{state.epoch}</strong><span className="text-xs text-gray-500 dark:text-gray-400"> / {MAX_EPOCHS}</span></div>
          <span role="status" className="rounded bg-gray-100 px-2 py-1 text-xs text-gray-700 dark:bg-gray-700 dark:text-gray-200">
            {busy ? 'Training' : state.epoch === 0 ? 'Untrained' : state.epoch >= MAX_EPOCHS ? 'Epoch limit reached' : 'Paused'}
          </span>
          <span className="text-xs text-gray-500 dark:text-gray-400">Training steps change weights; token steps inspect the sequence.</span>
        </div>
        {error && <p role="alert" className="mt-2 rounded bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">{error}</p>}
      </div>

      <nav aria-label="Playground sections" className="mb-2 flex shrink-0 gap-1 xl:hidden">
        {(['text', 'cell', 'prediction'] as const).map((name) => (
          <button key={name} type="button" aria-controls={`lstm-${name}-panel`} aria-pressed={panel === name}
            onClick={() => setPanel(name)}
            className={`flex-1 rounded px-2 py-1.5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${panel === name ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 dark:bg-gray-800 dark:text-gray-200'}`}>
            {name === 'text' ? 'Text' : name === 'cell' ? 'LSTM cell' : 'Prediction'}
          </button>
        ))}
      </nav>

      <main className="mb-8 grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-3 overflow-hidden xl:mb-0 xl:grid-cols-[minmax(210px,250px)_minmax(0,1fr)_minmax(280px,350px)]">
        <section id="lstm-text-panel" aria-labelledby="lstm-text-title" data-tour="playground-parameters" tabIndex={0}
          className={`${cardClass} ${scrollbarClass} min-h-0 space-y-2 overflow-y-auto p-3 pb-14 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 xl:pb-3 ${panel === 'text' ? 'block' : 'hidden'} xl:block`}>
          <h2 id="lstm-text-title" className="text-base font-bold">Text &amp; settings</h2>
          <p className="text-xs text-gray-600 dark:text-gray-300">A small, original toy corpus of {corpus.train.length} training and {corpus.test.length} held-out sentences.</p>
          <label className="block text-xs font-semibold" htmlFor="lstm-example">Example prefix</label>
          <select id="lstm-example" aria-label="Example prefix" value="" onChange={(event) => chooseExample(event.target.value)} className={`${fieldClass} w-full cursor-pointer`}>
            <option value="">Choose an example</option>
            {(['train', 'test'] as const).map((split) => (
              <optgroup key={split} label={split === 'train' ? 'Training sentences' : 'Held-out sentences'}>
                {corpus[split].slice(0, 4).map((sentence, exampleIndex) => (
                  <option key={`${split}:${sentence}`} value={`${split}:${exampleIndex}`}>{sentence.split(' ').slice(0, -1).join(' ')} ...</option>
                ))}
              </optgroup>
            ))}
          </select>
          <div>
            <label htmlFor="lstm-prompt" className="text-xs font-semibold">Your text</label>
            <textarea id="lstm-prompt" value={prompt} maxLength={240} rows={3}
              onChange={(event) => updatePrompt(event.target.value)}
              className={`${fieldClass} mt-1 w-full resize-none`} aria-describedby="lstm-prompt-help" />
            <p id="lstm-prompt-help" className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">Prediction only, not training. Up to 240 characters; lowercased, punctuation ignored. Avoid sensitive text.</p>
            {words.length > MAX_PROMPT_TOKENS && <p role="status" className="mt-1 text-xs text-amber-700 dark:text-amber-300">Using the most recent {MAX_PROMPT_TOKENS} words.</p>}
            {unknownWords.length > 0 && <p role="status" className="mt-1 break-words text-xs text-amber-700 dark:text-amber-300">Unknown words use &lt;unk&gt;: {Array.from(new Set(unknownWords)).join(', ')}. Predictions may be unreliable.</p>}
          </div>
          <div className="border-t border-gray-200 pt-2 dark:border-gray-700">
            <label htmlFor="lstm-units" className="flex justify-between gap-2 text-xs font-semibold"><span>Hidden units</span><span>{settings.hiddenSize}</span></label>
            <input id="lstm-units" type="range" min={2} max={12} step={2} value={settings.hiddenSize} disabled={busy}
              onChange={(event) => settings.setHiddenSize(Number(event.target.value))} className={rangeClass} />
          </div>
          <div>
            <label htmlFor="lstm-rate" className="block text-xs font-semibold">Learning rate</label>
            <select id="lstm-rate" value={settings.learningRate} disabled={busy}
              onChange={(event) => settings.setLearningRate(Number(event.target.value))}
              className={`${fieldClass} mt-1 w-full cursor-pointer`}>
              {LSTM_LEARNING_RATES.map((rate) => <option key={rate} value={rate}>{rate}</option>)}
            </select>
          </div>
          <label className="flex min-h-6 items-center gap-2 text-xs [@media(pointer:coarse)]:min-h-11">
            <input type="checkbox" checked={settings.compare} disabled={busy} onChange={(event) => settings.setCompare(event.target.checked)} className={checkboxClass} />
            Compare a basic RNN
          </label>
          <div className="flex items-center justify-between gap-2">
            <button type="button" disabled={busy} onClick={() => settings.setSeed((settings.seed + 1) >>> 0)}
              className="rounded border border-gray-300 px-2 py-1.5 text-xs font-semibold hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-700">Reshuffle data</button>
            <span className="text-xs text-gray-500 dark:text-gray-400">Seed: {settings.seed}</span>
          </div>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">Settings reset training. Models run locally. Shared links exclude your text and weights.</p>
        </section>

        <section id="lstm-cell-panel" aria-labelledby="lstm-cell-title" tabIndex={0}
          className={`${cardClass} ${scrollbarClass} min-h-0 space-y-3 overflow-y-auto p-3 pb-14 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 xl:pb-3 ${panel === 'cell' ? 'block' : 'hidden'} xl:block`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="lstm-cell-title" className="text-base font-bold">Inside the LSTM</h2>
            <label className="flex items-center gap-2 text-xs">Hidden unit
              <select aria-label="Hidden unit" value={unit} onChange={(event) => setUnit(Number(event.target.value))} className={fieldClass}>
                {Array.from({ length: settings.hiddenSize }, (_, indexValue) => <option key={indexValue} value={indexValue}>{indexValue + 1}</option>)}
              </select>
            </label>
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold">Select an input token</p>
            <div role="region" aria-label="Token timeline" tabIndex={0}
              className={`${scrollbarClass} flex gap-1 overflow-x-auto rounded border border-gray-200 p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 dark:border-gray-700`}>
              {['Start', ...visibleWords].map((word, wordIndex) => (
                <button key={`${wordIndex}:${word}`} type="button" aria-pressed={index === wordIndex}
                  aria-label={wordIndex === 0 ? 'Start of sequence' : `Token ${wordIndex}: ${word}`}
                  onClick={() => setSelectedStep(wordIndex)}
                  className={`shrink-0 rounded px-2 py-1.5 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${index === wordIndex ? 'bg-blue-600 font-semibold text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600'}`}>
                  {wordIndex > 0 && tokens[wordIndex] === 2 ? '<unk>' : word}
                </button>
              ))}
            </div>
            <div className="mt-2 flex items-center justify-between gap-2 text-xs">
              <button type="button" disabled={index === 0} onClick={() => setSelectedStep(index - 1)}
                className="rounded border border-gray-300 px-2 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-40 dark:border-gray-600">Previous token</button>
              <span className="text-gray-600 dark:text-gray-300">Step {index} of {frames.length - 1}</span>
              <button type="button" disabled={index === frames.length - 1} onClick={() => setSelectedStep(index + 1)}
                className="rounded border border-gray-300 px-2 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-40 dark:border-gray-600">Next token</button>
            </div>
          </div>
          <CellInspector frame={frame} unit={unit} />
          <p className="text-xs text-gray-600 dark:text-gray-300">The same cell processes each token in order. Select a different unit to inspect its own memory.</p>
        </section>

        <section id="lstm-prediction-panel" aria-labelledby="lstm-prediction-title" tabIndex={0}
          className={`${cardClass} ${scrollbarClass} min-h-0 space-y-2 overflow-y-auto p-3 pb-14 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 xl:pb-12 ${panel === 'prediction' ? 'block' : 'hidden'} xl:block`}>
          <div className="flex items-center justify-between gap-2">
            <h2 id="lstm-prediction-title" className="text-base font-bold">Next token</h2>
            <span className="text-xs text-gray-500 dark:text-gray-400">After step {index}</span>
          </div>
          <p className="text-xs text-gray-600 dark:text-gray-300">Model probabilities for the selected prefix. Several next words may be valid.</p>
          {observedNext && <p className="text-xs text-gray-600 dark:text-gray-300">Observed next word: <strong>{observedNext}</strong>{index === visibleWords.length && exampleTarget ? ` (${exampleTarget.split === 'test' ? 'held-out' : 'training'} example)` : ''}</p>}
          <ol className="space-y-2" aria-label="Top next-token predictions">
            {predictions.map(({ wordIndex, probability }) => (
              <li key={wordIndex}>
                <div className="flex justify-between gap-2 text-xs"><span className="font-semibold">{labelWord(wordIndex)}</span><span className="font-mono">{(probability * 100).toFixed(1)}%</span></div>
                <div className="mt-1 h-2 rounded bg-gray-200 dark:bg-gray-700"><div className="h-full rounded bg-blue-600" style={{ width: `${probability * 100}%` }} /></div>
              </li>
            ))}
          </ol>
          <LossChart state={state} rnn={rnnState} />
          <div className="text-xs text-gray-600 dark:text-gray-300">
            <p>LSTM trainable parameters: <strong>{engine.parameterCount()}</strong></p>
            {rnnEngine && rnnState && rnnTop !== null && rnnFrame && <>
              <p className="mt-1">RNN test loss: <strong>{rnnState.testLoss.toFixed(3)}</strong> &middot; parameters: <strong>{rnnEngine.parameterCount()}</strong></p>
              <p className="mt-1">RNN top prediction: <strong>{labelWord(rnnTop)}</strong> ({(rnnFrame.probabilities[rnnTop] * 100).toFixed(1)}%)</p>
              <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">Both models use the same split, hidden width and epochs, but have different parameter counts.</p>
            </>}
          </div>
          <p className="border-t border-gray-200 pt-2 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">A toy corpus, not a general language model.</p>
        </section>
      </main>
    </div>
  )
}

export function LSTMPlayground() {
  const settings = useLSTMPlayground()
  const [prompt, setPrompt] = useState('the cat sat on the')
  const [showExplanation, setShowExplanation] = useState(false)
  const [relatedOpen, setRelatedOpen] = useState(false)
  const corpus = useMemo(() => createTextCorpus(settings.seed), [settings.seed])
  const modelKey = `${settings.hiddenSize}:${settings.learningRate}:${settings.seed}:${settings.compare}`

  return (
    <div className="h-screen overflow-hidden bg-gray-50 p-2 text-gray-900 dark:bg-gray-900 dark:text-gray-100 sm:p-4">
      <div className="flex h-full flex-col">
        <PlaygroundHeader title="LSTM Playground" onOpenTheory={() => setShowExplanation(true)}><ShareButton /></PlaygroundHeader>
        <p className="mb-2 hidden text-sm text-gray-600 dark:text-gray-300 sm:block [@media(max-height:500px)]:hidden">Train a small text model and inspect how its memory changes with each word.</p>
        {settings.isReady
          ? <Workspace modelKey={modelKey} settings={settings} corpus={corpus} prompt={prompt} setPrompt={setPrompt} />
          : <p role="status" className="text-sm text-gray-600 dark:text-gray-300">Preparing the text model...</p>}
        <div className="fixed bottom-0 right-4 z-50 w-96 max-w-[calc(100vw-2rem)]">
          <div className={`${cardClass} rounded-b-none shadow-2xl`}>
            <button type="button" aria-label="Toggle related algorithms" aria-expanded={relatedOpen} aria-controls="lstm-related-algorithms"
              onClick={() => setRelatedOpen(!relatedOpen)} data-tour="playground-related"
              className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 dark:hover:bg-gray-700">
              <span className="text-sm font-semibold">Related Algorithms</span><span aria-hidden="true">{relatedOpen ? '−' : '+'}</span>
            </button>
            {relatedOpen && <div id="lstm-related-algorithms" className={`${scrollbarClass} max-h-[60vh] overflow-y-auto border-t border-gray-200 px-4 pb-4 pt-2 dark:border-gray-700`}>
              <RelatedAlgorithms route="lstm-playground" type="ml" compact />
            </div>}
          </div>
        </div>
      </div>
      <TheoryModal isOpen={showExplanation} onClose={() => setShowExplanation(false)}
        theoryFile="/theory/ml/lstm-playground.md" title="Understanding LSTMs" />
    </div>
  )
}
