import { TextSequenceEngine, type TextSequenceSnapshot } from '../engines/TextSequenceEngine'

export type TextSequenceWorkerRequest = {
  type: 'start'
  mode: 'step' | 'play' | 'run'
  lstm: TextSequenceSnapshot
  rnn: TextSequenceSnapshot | null
}

export type TextSequenceWorkerResponse =
  | { type: 'progress' | 'done'; lstm: TextSequenceSnapshot; rnn: TextSequenceSnapshot | null }
  | { type: 'error'; error: string }

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<TextSequenceWorkerRequest>) => void) | null
  postMessage: (message: TextSequenceWorkerResponse) => void
}

workerScope.onmessage = (event) => {
  try {
    const { mode } = event.data
    const lstm = TextSequenceEngine.fromSnapshot(event.data.lstm)
    const rnn = event.data.rnn ? TextSequenceEngine.fromSnapshot(event.data.rnn) : null
    const maxEpochs = event.data.lstm.config.maxEpochs

    const advance = () => {
      try {
        const count = mode === 'run' ? 3 : 1
        for (let i = 0; i < count && lstm.getState().epoch < maxEpochs; i++) {
          lstm.step()
          rnn?.step()
        }
        const done = mode === 'step' || lstm.getState().epoch >= maxEpochs
        workerScope.postMessage({
          type: done ? 'done' : 'progress',
          lstm: lstm.createSnapshot(),
          rnn: rnn?.createSnapshot() ?? null,
        })
        if (!done) setTimeout(advance, mode === 'play' ? 100 : 0)
      } catch (error) {
        workerScope.postMessage({
          type: 'error',
          error: error instanceof Error ? error.message : 'Text model training failed.',
        })
      }
    }

    advance()
  } catch (error) {
    workerScope.postMessage({
      type: 'error',
      error: error instanceof Error ? error.message : 'Text model initialization failed.',
    })
  }
}
