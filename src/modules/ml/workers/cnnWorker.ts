import { CNNEngine, type CNNSnapshot } from '../engines/CNNEngine'

export type CNNWorkerRequest = {
  type: 'start'
  mode: 'step' | 'play' | 'run'
  snapshot: CNNSnapshot
}

export type CNNWorkerResponse =
  | { type: 'progress' | 'done'; snapshot: CNNSnapshot }
  | { type: 'error'; error: string }

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<CNNWorkerRequest>) => void) | null
  postMessage: (message: CNNWorkerResponse) => void
}

workerScope.onmessage = (event) => {
  try {
    const { mode, snapshot } = event.data
    const engine = CNNEngine.fromSnapshot(snapshot)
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
          error: error instanceof Error ? error.message : 'CNN training failed.',
        })
      }
    }
    advance()
  } catch (error) {
    workerScope.postMessage({
      type: 'error',
      error: error instanceof Error ? error.message : 'CNN initialization failed.',
    })
  }
}
