import { START_TOKEN } from '../data/lstmTextDataset'

export type SequenceModel = 'lstm' | 'rnn'

export interface TextSequenceConfig {
  model: SequenceModel
  vocabulary: string[]
  train: number[][]
  test: number[][]
  hiddenSize: number
  learningRate: number
  seed: number
  batchSize: number
  maxEpochs: number
}

export interface SequenceParameters {
  embedding: number[][]
  recurrent: number[][]
  recurrentBias: number[]
  output: number[][]
  outputBias: number[]
}

export interface SequenceFrame {
  token: number
  previousHidden: number[]
  previousCell: number[]
  forget: number[]
  input: number[]
  candidate: number[]
  outputGate: number[]
  cell: number[]
  hidden: number[]
  probabilities: number[]
  maximumLogit: number
  logDenominator: number
  logits: number[]
}

export interface TextSequenceState {
  epoch: number
  trainLoss: number
  testLoss: number
  trainHistory: number[]
  testHistory: number[]
}

export interface TextSequenceSnapshot {
  config: TextSequenceConfig
  parameters: SequenceParameters
  rngState: number
  state: TextSequenceState
}

const zeros = (size: number) => new Array<number>(size).fill(0)
const matrix = (rows: number, columns: number) => Array.from({ length: rows }, () => zeros(columns))
const sigmoid = (value: number) => 1 / (1 + Math.exp(-value))

function cloneParameters(parameters: SequenceParameters): SequenceParameters {
  return {
    embedding: parameters.embedding.map((row) => [...row]),
    recurrent: parameters.recurrent.map((row) => [...row]),
    recurrentBias: [...parameters.recurrentBias],
    output: parameters.output.map((row) => [...row]),
    outputBias: [...parameters.outputBias],
  }
}

function parameterArrays(parameters: SequenceParameters): number[][] {
  return [
    ...parameters.embedding, ...parameters.recurrent, parameters.recurrentBias,
    ...parameters.output, parameters.outputBias,
  ]
}

function validateSequence(sequence: number[], vocabularySize: number): void {
  if (sequence.length < 2 || sequence[0] !== 0 ||
      sequence.slice(1).some((token) => !Number.isInteger(token) || token <= 0 || token >= vocabularySize)) {
    throw new Error('Each sequence must start with the start token and contain valid targets.')
  }
}

export class TextSequenceEngine {
  private readonly config: TextSequenceConfig
  private parameters: SequenceParameters
  private rngState: number
  private state: TextSequenceState

  constructor(config: TextSequenceConfig) {
    if (!Number.isInteger(config.hiddenSize) || config.hiddenSize < 1 || config.hiddenSize > 32) {
      throw new Error('Hidden units must be an integer between 1 and 32.')
    }
    if (!Number.isFinite(config.learningRate) || config.learningRate <= 0 || config.learningRate > 1) {
      throw new Error('Learning rate must be greater than 0 and at most 1.')
    }
    if (!Number.isInteger(config.batchSize) || config.batchSize < 1 ||
        !Number.isInteger(config.maxEpochs) || config.maxEpochs < 1) {
      throw new Error('Batch size and maximum epochs must be positive integers.')
    }
    if (!Number.isInteger(config.seed) || config.seed < 0 || config.seed > 4294967295) {
      throw new Error('Seed must be an unsigned 32-bit integer.')
    }
    if (config.vocabulary.length < 3 || new Set(config.vocabulary).size !== config.vocabulary.length ||
        config.vocabulary[0] !== START_TOKEN || !config.train.length || !config.test.length) {
      throw new Error('A valid vocabulary and non-empty training and test sets are required.')
    }
    for (const sequence of [...config.train, ...config.test]) {
      validateSequence(sequence, config.vocabulary.length)
    }
    this.config = config
    this.rngState = config.seed >>> 0
    this.parameters = this.initializeParameters()
    // Both models use the same seeded batch order despite different parameter counts.
    this.rngState = (config.seed ^ 0x9e3779b9) >>> 0
    const trainLoss = this.evaluate(config.train)
    const testLoss = this.evaluate(config.test)
    this.state = { epoch: 0, trainLoss, testLoss, trainHistory: [trainLoss], testHistory: [testLoss] }
  }

  private random(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0
    return this.rngState / 4294967296
  }

  private initializeParameters(): SequenceParameters {
    const h = this.config.hiddenSize
    const v = this.config.vocabulary.length
    const gates = this.config.model === 'lstm' ? 4 : 1
    const initialize = (rows: number, columns: number) => {
      const scale = Math.sqrt(6 / (rows + columns))
      return matrix(rows, columns).map((row) => row.map(() => (this.random() * 2 - 1) * scale))
    }
    return {
      embedding: initialize(v, h),
      recurrent: initialize(gates * h, 2 * h),
      recurrentBias: zeros(gates * h),
      output: initialize(v, h),
      outputBias: zeros(v),
    }
  }

  private emptyParameters(): SequenceParameters {
    const h = this.config.hiddenSize
    const v = this.config.vocabulary.length
    const gates = this.config.model === 'lstm' ? 4 : 1
    return {
      embedding: matrix(v, h),
      recurrent: matrix(gates * h, 2 * h),
      recurrentBias: zeros(gates * h),
      output: matrix(v, h),
      outputBias: zeros(v),
    }
  }

  forward(tokens: number[]): SequenceFrame[] {
    if (tokens.some((token) => !Number.isInteger(token) || token < 0 || token >= this.config.vocabulary.length)) {
      throw new Error('Cannot process a token outside the vocabulary.')
    }
    const h = this.config.hiddenSize
    let previousHidden = zeros(h)
    let previousCell = zeros(h)
    return tokens.map((token) => {
      const embedding = this.parameters.embedding[token]
      const preactivation = this.parameters.recurrent.map((weights, row) => {
        let value = this.parameters.recurrentBias[row]
        for (let k = 0; k < h; k++) value += weights[k] * embedding[k] + weights[h + k] * previousHidden[k]
        return value
      })
      const forget = this.config.model === 'lstm' ? preactivation.slice(0, h).map(sigmoid) : []
      const input = this.config.model === 'lstm' ? preactivation.slice(h, 2 * h).map(sigmoid) : []
      const candidate = (this.config.model === 'lstm' ? preactivation.slice(2 * h, 3 * h) : preactivation).map(Math.tanh)
      const outputGate = this.config.model === 'lstm' ? preactivation.slice(3 * h, 4 * h).map(sigmoid) : []
      const cell = this.config.model === 'lstm'
        ? candidate.map((value, k) => forget[k] * previousCell[k] + input[k] * value)
        : []
      const hidden = this.config.model === 'lstm'
        ? cell.map((value, k) => outputGate[k] * Math.tanh(value))
        : [...candidate]
      const logits = this.parameters.output.map((weights, index) => {
        if (index === 0) return Number.NEGATIVE_INFINITY
        let value = this.parameters.outputBias[index]
        for (let k = 0; k < h; k++) value += weights[k] * hidden[k]
        return value
      })
      const maximum = Math.max(...logits)
      if (!Number.isFinite(maximum)) throw new Error('The model produced non-finite scores.')
      const denominator = logits.reduce((sum, value) => sum + Math.exp(value - maximum), 0)
      const logDenominator = Math.log(denominator)
      const probabilities = logits.map((value) => Math.exp(value - maximum) / denominator)
      const frame = {
        token, previousHidden, previousCell, forget, input, candidate, outputGate,
        cell, hidden, probabilities, maximumLogit: maximum, logDenominator, logits,
      }
      previousHidden = hidden
      previousCell = cell
      return frame
    })
  }

  sequenceLoss(sequence: number[]): number {
    validateSequence(sequence, this.config.vocabulary.length)
    const frames = this.forward(sequence.slice(0, -1))
    const loss = frames.reduce(
      (total, frame, index) => total + frame.logDenominator + (frame.maximumLogit - frame.logits[sequence[index + 1]]),
      0
    ) / frames.length
    if (!Number.isFinite(loss)) throw new Error('The model produced a non-finite loss.')
    return loss
  }

  private evaluate(sequences: number[][]): number {
    let loss = 0
    let targets = 0
    for (const sequence of sequences) {
      const count = sequence.length - 1
      loss += this.sequenceLoss(sequence) * count
      targets += count
    }
    const result = loss / targets
    if (!Number.isFinite(result)) throw new Error('Training produced a non-finite loss.')
    return result
  }

  private accumulateGradients(sequence: number[], gradients: SequenceParameters): number {
    const frames = this.forward(sequence.slice(0, -1))
    let nextHidden = zeros(this.config.hiddenSize)
    let nextCell = zeros(this.config.hiddenSize)
    for (let t = frames.length - 1; t >= 0; t--) {
      const frame = frames[t]
      const outputGradient = [...frame.probabilities]
      outputGradient[sequence[t + 1]] -= 1
      const hiddenGradient = this.accumulateOutputGradients(frame, outputGradient, nextHidden, gradients)
      const { preactivationGradient, previousCellGradient } = this.cellGradients(frame, hiddenGradient, nextCell)
      nextHidden = this.accumulateRecurrentGradients(frame, preactivationGradient, gradients)
      nextCell = previousCellGradient
    }
    return frames.length
  }

  /** Output projection backprop; returns the gradient reaching this step's hidden state. */
  private accumulateOutputGradients(
    frame: SequenceFrame, outputGradient: number[], nextHidden: number[], gradients: SequenceParameters,
  ): number[] {
    const h = this.config.hiddenSize
    const hiddenGradient = [...nextHidden]
    for (let row = 1; row < this.config.vocabulary.length; row++) {
      const delta = outputGradient[row]
      gradients.outputBias[row] += delta
      for (let k = 0; k < h; k++) {
        gradients.output[row][k] += delta * frame.hidden[k]
        hiddenGradient[k] += delta * this.parameters.output[row][k]
      }
    }
    return hiddenGradient
  }

  /** Gate (LSTM) or tanh (RNN) preactivation gradients, plus the cell-state gradient for the previous step. */
  private cellGradients(
    frame: SequenceFrame, hiddenGradient: number[], nextCell: number[],
  ): { preactivationGradient: number[]; previousCellGradient: number[] } {
    const h = this.config.hiddenSize
    const preactivationGradient = zeros(this.parameters.recurrent.length)
    const previousCellGradient = zeros(h)
    for (let k = 0; k < h; k++) {
      if (this.config.model === 'lstm') {
        const tanhCell = Math.tanh(frame.cell[k])
        const cellGradient = nextCell[k] + hiddenGradient[k] * frame.outputGate[k] * (1 - tanhCell * tanhCell)
        preactivationGradient[k] = cellGradient * frame.previousCell[k] * frame.forget[k] * (1 - frame.forget[k])
        preactivationGradient[h + k] = cellGradient * frame.candidate[k] * frame.input[k] * (1 - frame.input[k])
        preactivationGradient[2 * h + k] = cellGradient * frame.input[k] * (1 - frame.candidate[k] ** 2)
        preactivationGradient[3 * h + k] = hiddenGradient[k] * tanhCell * frame.outputGate[k] * (1 - frame.outputGate[k])
        previousCellGradient[k] = cellGradient * frame.forget[k]
      } else {
        preactivationGradient[k] = hiddenGradient[k] * (1 - frame.hidden[k] ** 2)
      }
    }
    return { preactivationGradient, previousCellGradient }
  }

  /** Recurrent and embedding gradients for one step; returns the gradient on the previous hidden state. */
  private accumulateRecurrentGradients(
    frame: SequenceFrame, preactivationGradient: number[], gradients: SequenceParameters,
  ): number[] {
    const h = this.config.hiddenSize
    const previousHiddenGradient = zeros(h)
    for (let row = 0; row < preactivationGradient.length; row++) {
      const delta = preactivationGradient[row]
      gradients.recurrentBias[row] += delta
      for (let k = 0; k < h; k++) {
        gradients.recurrent[row][k] += delta * this.parameters.embedding[frame.token][k]
        gradients.recurrent[row][h + k] += delta * frame.previousHidden[k]
        gradients.embedding[frame.token][k] += delta * this.parameters.recurrent[row][k]
        previousHiddenGradient[k] += delta * this.parameters.recurrent[row][h + k]
      }
    }
    return previousHiddenGradient
  }

  private applyGradients(gradients: SequenceParameters, targets: number): void {
    const gradientArrays = parameterArrays(gradients)
    const parameterRows = parameterArrays(this.parameters)
    const norm = Math.sqrt(gradientArrays.reduce(
      (sum, row) => sum + row.reduce((rowSum, value) => rowSum + (value / targets) ** 2, 0), 0
    ))
    if (!Number.isFinite(norm)) throw new Error('Training diverged. Try a lower learning rate.')
    const factor = Math.min(1, 5 / Math.max(norm, Number.EPSILON)) / targets
    for (let row = 0; row < parameterRows.length; row++) {
      for (let column = 0; column < parameterRows[row].length; column++) {
        const value = parameterRows[row][column] - this.config.learningRate * factor * gradientArrays[row][column]
        if (!Number.isFinite(value)) throw new Error('Training diverged. Try a lower learning rate.')
        parameterRows[row][column] = value
      }
    }
  }

  step(): void {
    if (this.state.epoch >= this.config.maxEpochs) return
    const previousParameters = cloneParameters(this.parameters)
    const previousRngState = this.rngState
    try {
      const order = this.config.train.map((_, index) => index)
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1))
        ;[order[i], order[j]] = [order[j], order[i]]
      }
      for (let start = 0; start < order.length; start += this.config.batchSize) {
        const gradients = this.emptyParameters()
        let targets = 0
        for (const index of order.slice(start, start + this.config.batchSize)) {
          targets += this.accumulateGradients(this.config.train[index], gradients)
        }
        this.applyGradients(gradients, targets)
      }
      const trainLoss = this.evaluate(this.config.train)
      const testLoss = this.evaluate(this.config.test)
      this.state = {
        epoch: this.state.epoch + 1,
        trainLoss,
        testLoss,
        trainHistory: [...this.state.trainHistory, trainLoss],
        testHistory: [...this.state.testHistory, testLoss],
      }
    } catch (error) {
      this.parameters = previousParameters
      this.rngState = previousRngState
      throw error
    }
  }

  getState(): TextSequenceState {
    return { ...this.state, trainHistory: [...this.state.trainHistory], testHistory: [...this.state.testHistory] }
  }

  parameterCount(): number {
    const total = parameterArrays(this.parameters).reduce((sum, row) => sum + row.length, 0)
    // The start token is input-only, so its output row is never trained.
    return total - this.config.hiddenSize - 1
  }

  createSnapshot(): TextSequenceSnapshot {
    return { config: this.config, parameters: cloneParameters(this.parameters), rngState: this.rngState, state: this.getState() }
  }

  static fromSnapshot(snapshot: TextSequenceSnapshot): TextSequenceEngine {
    const engine = new TextSequenceEngine(snapshot.config)
    engine.parameters = cloneParameters(snapshot.parameters)
    engine.rngState = snapshot.rngState
    engine.state = {
      ...snapshot.state,
      trainHistory: [...snapshot.state.trainHistory],
      testHistory: [...snapshot.state.testHistory],
    }
    return engine
  }

  _debugGradients(sequence: number[]): SequenceParameters {
    validateSequence(sequence, this.config.vocabulary.length)
    const gradients = this.emptyParameters()
    const targets = this.accumulateGradients(sequence, gradients)
    for (const row of parameterArrays(gradients)) {
      for (let index = 0; index < row.length; index++) row[index] /= targets
    }
    return gradients
  }
}
