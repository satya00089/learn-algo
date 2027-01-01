import { NeuralNetworkEngine, type NeuralNetworkSnapshot } from '../engines/NeuralNetworkEngine'

export type NeuralNetworkWorkerRequest =
  | { type: 'start'; mode: 'play' | 'run'; snapshot: NeuralNetworkSnapshot }
  | { type: 'learning-rate'; learningRate: number }

export type NeuralNetworkWorkerResponse =
  | { type: 'progress' | 'done'; snapshot: NeuralNetworkSnapshot }
  | { type: 'error'; error: string }

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<NeuralNetworkWorkerRequest>) => void) | null
  postMessage: (message: NeuralNetworkWorkerResponse) => void
}

let engine: NeuralNetworkEngine | null = null

function playChunk() {
  if (!engine) return
  try {
    for (let i = 0; i < 5 && !engine.getState().stopReason; i++) engine.step()
    const snapshot = engine.createSnapshot()
    const done = snapshot.state.stopReason !== null
    workerScope.postMessage({ type: done ? 'done' : 'progress', snapshot })
    if (!done) setTimeout(playChunk, 100)
  } catch (error) {
    workerScope.postMessage({
      type: 'error',
      error: error instanceof Error ? error.message : 'Neural network worker failed.',
    })
  }
}

workerScope.onmessage = (event: MessageEvent<NeuralNetworkWorkerRequest>) => {
  try {
    if (event.data.type === 'learning-rate') {
      engine?.updateLearningRate(event.data.learningRate)
      return
    }

    engine = NeuralNetworkEngine.fromSnapshot(event.data.snapshot)
    if (event.data.mode === 'run') {
      engine.run()
      workerScope.postMessage({ type: 'done', snapshot: engine.createSnapshot() })
    } else {
      playChunk()
    }
  } catch (error) {
    workerScope.postMessage({
      type: 'error',
      error: error instanceof Error ? error.message : 'Neural network worker failed.',
    })
  }
}
