import { AutoencoderEngine, type AutoencoderSnapshot } from '../engines/AutoencoderEngine'

export type AutoencoderWorkerRequest = {
  type: 'start'
  mode: 'step' | 'play' | 'run'
  snapshot: AutoencoderSnapshot
}

export type AutoencoderWorkerResponse =
  | { type: 'progress' | 'done'; snapshot: AutoencoderSnapshot }
  | { type: 'error'; error: string }

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<AutoencoderWorkerRequest>) => void) | null
  postMessage: (message: AutoencoderWorkerResponse) => void
}

workerScope.onmessage = (event) => {
  try {
    const { mode, snapshot } = event.data
    const engine = AutoencoderEngine.fromSnapshot(snapshot)
    const advance = () => {
      try {
        const count = mode === 'run' ? 5 : 1
        for (let i = 0; i < count && engine.getState().epoch < snapshot.config.maxEpochs; i++) {
          engine.step()
        }
        const done = mode === 'step' || engine.getState().epoch >= snapshot.config.maxEpochs
        workerScope.postMessage({ type: done ? 'done' : 'progress', snapshot: engine.createSnapshot() })
        if (!done) setTimeout(advance, mode === 'play' ? 100 : 0)
      } catch (error) {
        workerScope.postMessage({
          type: 'error',
          error: error instanceof Error ? error.message : 'Autoencoder training failed.',
        })
      }
    }
    advance()
  } catch (error) {
    workerScope.postMessage({
      type: 'error',
      error: error instanceof Error ? error.message : 'Autoencoder initialization failed.',
    })
  }
}
