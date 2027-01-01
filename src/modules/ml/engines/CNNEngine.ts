import { AUTOENCODER_PIXELS, AUTOENCODER_SIDE, type AutoencoderSample } from '../data/autoencoderDataset'

export const CNN_CLASSES = ['Vertical bar', 'Horizontal bar', 'Diagonal', 'Reverse diagonal', 'Cross', 'Box'] as const
export const CNN_KERNEL_SIDE = 3
export const CNN_POOL_SIDE_SIZE = 2

/** 0 = valid convolution (6x6 map). 1 = zero padding of one pixel on each side (8x8 map). */
export type CNNPadding = 0 | 1

export interface CNNGeometry {
  padding: CNNPadding
  featureSide: number
  poolSide: number
  windows: number
}

export function cnnGeometry(padding: CNNPadding): CNNGeometry {
  const featureSide = AUTOENCODER_SIDE + 2 * padding - CNN_KERNEL_SIDE + 1
  const poolSide = featureSide / CNN_POOL_SIDE_SIZE
  return { padding, featureSide, poolSide, windows: featureSide * featureSide }
}

export interface CNNConfig {
  train: AutoencoderSample[]
  test: AutoencoderSample[]
  filters: number
  learningRate: number
  seed: number
  /** Zero padding around the image. Defaults to 0 (no padding). */
  padding?: CNNPadding
  /** Class names; samples are matched by `family`. Defaults to the six toy shapes. */
  classes?: readonly string[]
  batchSize: number
  maxEpochs: number
}

export interface CNNParameters {
  kernels: number[][]
  convolutionBiases: number[]
  outputWeights: number[][]
  outputBiases: number[]
}

export interface CNNForward {
  convolution: number[][]
  activation: number[][]
  pooled: number[][]
  poolIndices: number[][]
  logits: number[]
  probabilities: number[]
  maximumLogit: number
  logDenominator: number
}

export interface CNNState {
  epoch: number
  trainLoss: number
  testLoss: number
  trainAccuracy: number
  testAccuracy: number
  trainHistory: number[]
  testHistory: number[]
}

export interface CNNSnapshot {
  config: CNNConfig
  parameters: CNNParameters
  rngState: number
  state: CNNState
}

const zeros = (size: number) => new Array<number>(size).fill(0)
const matrix = (rows: number, columns: number) => Array.from({ length: rows }, () => zeros(columns))

function cloneParameters(parameters: CNNParameters): CNNParameters {
  return {
    kernels: parameters.kernels.map((row) => [...row]),
    convolutionBiases: [...parameters.convolutionBiases],
    outputWeights: parameters.outputWeights.map((row) => [...row]),
    outputBiases: [...parameters.outputBiases],
  }
}

function parameterRows(parameters: CNNParameters): number[][] {
  return [...parameters.kernels, parameters.convolutionBiases, ...parameters.outputWeights, parameters.outputBiases]
}

function validateInput(input: number[]): void {
  if (input.length !== AUTOENCODER_PIXELS || input.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new Error('Each image must contain 64 finite pixel values between 0 and 1.')
  }
}

/** Pixel value with zeros outside the image (used by padded convolution). */
function pixelAt(input: number[], row: number, column: number): number {
  return row >= 0 && row < AUTOENCODER_SIDE && column >= 0 && column < AUTOENCODER_SIDE
    ? input[row * AUTOENCODER_SIDE + column]
    : 0
}

function classIndex(sample: AutoencoderSample, classes: readonly string[]): number {
  const index = classes.indexOf(sample.family)
  if (index < 0) throw new Error(`Unknown image class: ${sample.family}`)
  return index
}

/** Strongest activation in the 2x2 pool window whose top-left corner is (row, column) in feature coordinates. */
function strongestInWindow(activation: number[], featureSide: number, row: number, column: number): number {
  let best = (row * 2) * featureSide + column * 2
  for (let y = 0; y < CNN_POOL_SIDE_SIZE; y++) {
    for (let x = 0; x < CNN_POOL_SIDE_SIZE; x++) {
      const candidate = (row * 2 + y) * featureSide + column * 2 + x
      if (activation[candidate] > activation[best]) best = candidate
    }
  }
  return best
}

function poolFilter(activation: number[], featureSide: number, poolSide: number): { pooled: number[]; indices: number[] } {
  const pooled = zeros(poolSide * poolSide)
  const indices = zeros(poolSide * poolSide)
  for (let row = 0; row < poolSide; row++) {
    for (let column = 0; column < poolSide; column++) {
      const best = strongestInWindow(activation, featureSide, row, column)
      const index = row * poolSide + column
      pooled[index] = activation[best]
      indices[index] = best
    }
  }
  return { pooled, indices }
}

function classScore(weights: number[], bias: number, features: number[]): number {
  let sum = bias
  for (let i = 0; i < features.length; i++) sum += weights[i] * features[i]
  if (!Number.isFinite(sum)) throw new Error('The CNN produced non-finite class scores.')
  return sum
}

export class CNNEngine {
  private readonly config: CNNConfig
  private readonly classes: readonly string[]
  private readonly geometry: CNNGeometry
  private parameters: CNNParameters
  private rngState: number
  private state: CNNState

  constructor(config: CNNConfig) {
    if (!Number.isInteger(config.filters) || config.filters < 1 || config.filters > 6) {
      throw new Error('The model must have between 1 and 6 filters.')
    }
    const padding = config.padding ?? 0
    if (padding !== 0 && padding !== 1) throw new Error('Padding must be 0 or 1.')
    if (!Number.isFinite(config.learningRate) || config.learningRate <= 0 || config.learningRate > 1) {
      throw new Error('Learning rate must be greater than 0 and at most 1.')
    }
    if (!Number.isInteger(config.seed) || config.seed < 0 || config.seed > 4294967295 ||
        !Number.isInteger(config.batchSize) || config.batchSize < 1 ||
        !Number.isInteger(config.maxEpochs) || config.maxEpochs < 1) {
      throw new Error('Seed, batch size, or epoch limit is invalid.')
    }
    if (!config.train.length || !config.test.length) throw new Error('Training and test images are required.')
    const classes = config.classes ?? CNN_CLASSES
    if (classes.length < 2 || new Set(classes).size !== classes.length) {
      throw new Error('The model needs at least two distinct classes.')
    }
    for (const sample of [...config.train, ...config.test]) {
      validateInput(sample.input)
      classIndex(sample, classes)
    }
    this.config = { ...config, padding }
    this.classes = classes
    this.geometry = cnnGeometry(padding)
    this.rngState = config.seed >>> 0
    this.parameters = this.initializeParameters()
    this.rngState = (config.seed ^ 0x9e3779b9) >>> 0
    const train = this.evaluate(config.train)
    const test = this.evaluate(config.test)
    this.state = {
      epoch: 0,
      trainLoss: train.loss,
      testLoss: test.loss,
      trainAccuracy: train.accuracy,
      testAccuracy: test.accuracy,
      trainHistory: [train.loss],
      testHistory: [test.loss],
    }
  }

  private random(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0
    return this.rngState / 4294967296
  }

  private initializeParameters(): CNNParameters {
    const { poolSide } = this.geometry
    const features = this.config.filters * poolSide * poolSide
    const kernelScale = Math.sqrt(6 / (CNN_KERNEL_SIDE * CNN_KERNEL_SIDE * 2))
    const outputScale = Math.sqrt(6 / (features + this.classes.length))
    return {
      kernels: matrix(this.config.filters, CNN_KERNEL_SIDE * CNN_KERNEL_SIDE)
        .map((row) => row.map(() => (this.random() * 2 - 1) * kernelScale)),
      convolutionBiases: new Array<number>(this.config.filters).fill(0.05),
      outputWeights: matrix(this.classes.length, features)
        .map((row) => row.map(() => (this.random() * 2 - 1) * outputScale)),
      outputBiases: zeros(this.classes.length),
    }
  }

  private emptyParameters(): CNNParameters {
    return {
      kernels: this.parameters.kernels.map((row) => zeros(row.length)),
      convolutionBiases: zeros(this.parameters.convolutionBiases.length),
      outputWeights: this.parameters.outputWeights.map((row) => zeros(row.length)),
      outputBiases: zeros(this.parameters.outputBiases.length),
    }
  }

  forward(input: number[]): CNNForward {
    validateInput(input)
    const { featureSide, poolSide } = this.geometry
    const convolution: number[][] = []
    const activation: number[][] = []
    const pooled: number[][] = []
    const poolIndices: number[][] = []
    for (let filter = 0; filter < this.config.filters; filter++) {
      const maps = this.convolveFilter(input, filter)
      const pools = poolFilter(maps.activation, featureSide, poolSide)
      convolution.push(maps.convolution)
      activation.push(maps.activation)
      pooled.push(pools.pooled)
      poolIndices.push(pools.indices)
    }
    const features = pooled.flat()
    const logits = this.parameters.outputWeights.map((weights, classNumber) =>
      classScore(weights, this.parameters.outputBiases[classNumber], features))
    const maximumLogit = Math.max(...logits)
    const denominator = logits.reduce((sum, value) => sum + Math.exp(value - maximumLogit), 0)
    const probabilities = logits.map((value) => Math.exp(value - maximumLogit) / denominator)
    return { convolution, activation, pooled, poolIndices, logits, probabilities, maximumLogit, logDenominator: Math.log(denominator) }
  }

  private convolveFilter(input: number[], filter: number): { convolution: number[]; activation: number[] } {
    const { featureSide } = this.geometry
    const convolution = zeros(featureSide * featureSide)
    const activation = zeros(featureSide * featureSide)
    for (let row = 0; row < featureSide; row++) {
      for (let column = 0; column < featureSide; column++) {
        const sum = this.convolutionAt(input, filter, row, column)
        const index = row * featureSide + column
        convolution[index] = sum
        activation[index] = Math.max(0, sum)
      }
    }
    return { convolution, activation }
  }

  private convolutionAt(input: number[], filter: number, row: number, column: number): number {
    const { padding } = this.geometry
    let sum = this.parameters.convolutionBiases[filter]
    for (let y = 0; y < CNN_KERNEL_SIDE; y++) {
      for (let x = 0; x < CNN_KERNEL_SIDE; x++) {
        sum += pixelAt(input, row + y - padding, column + x - padding) *
          this.parameters.kernels[filter][y * CNN_KERNEL_SIDE + x]
      }
    }
    if (!Number.isFinite(sum)) throw new Error('The CNN produced a non-finite convolution value.')
    return sum
  }

  sampleLoss(sample: AutoencoderSample): number {
    const result = this.forward(sample.input)
    const loss = result.logDenominator + (result.maximumLogit - result.logits[classIndex(sample, this.classes)])
    if (!Number.isFinite(loss)) throw new Error('The CNN produced a non-finite loss.')
    return loss
  }

  private evaluate(samples: AutoencoderSample[]): { loss: number; accuracy: number } {
    let loss = 0
    let correct = 0
    for (const sample of samples) {
      const result = this.forward(sample.input)
      const target = classIndex(sample, this.classes)
      loss += result.logDenominator + (result.maximumLogit - result.logits[target])
      const prediction = result.probabilities.indexOf(Math.max(...result.probabilities))
      if (prediction === target) correct++
    }
    const mean = loss / samples.length
    if (!Number.isFinite(mean)) throw new Error('Training produced a non-finite loss.')
    return { loss: mean, accuracy: correct / samples.length }
  }

  private accumulateGradients(sample: AutoencoderSample, gradients: CNNParameters): void {
    const result = this.forward(sample.input)
    const outputDelta = [...result.probabilities]
    outputDelta[classIndex(sample, this.classes)] -= 1
    const featureGradient = this.accumulateOutputGradients(outputDelta, result.pooled.flat(), gradients)
    for (let filter = 0; filter < this.config.filters; filter++) {
      this.accumulateFilterGradients(sample.input, result, filter, featureGradient, gradients)
    }
  }

  private accumulateOutputGradients(outputDelta: number[], features: number[], gradients: CNNParameters): number[] {
    const featureGradient = zeros(features.length)
    for (let output = 0; output < this.classes.length; output++) {
      gradients.outputBiases[output] += outputDelta[output]
      for (let feature = 0; feature < features.length; feature++) {
        gradients.outputWeights[output][feature] += outputDelta[output] * features[feature]
        featureGradient[feature] += outputDelta[output] * this.parameters.outputWeights[output][feature]
      }
    }
    return featureGradient
  }

  private accumulateFilterGradients(
    input: number[], result: CNNForward, filter: number, featureGradient: number[], gradients: CNNParameters,
  ): void {
    const { padding, featureSide, poolSide } = this.geometry
    const poolCount = poolSide * poolSide
    for (let pool = 0; pool < poolCount; pool++) {
      const index = result.poolIndices[filter][pool]
      if (result.convolution[filter][index] <= 0) continue
      const delta = featureGradient[filter * poolCount + pool]
      const row = Math.floor(index / featureSide)
      const column = index % featureSide
      gradients.convolutionBiases[filter] += delta
      for (let y = 0; y < CNN_KERNEL_SIDE; y++) {
        for (let x = 0; x < CNN_KERNEL_SIDE; x++) {
          gradients.kernels[filter][y * CNN_KERNEL_SIDE + x] +=
            delta * pixelAt(input, row + y - padding, column + x - padding)
        }
      }
    }
  }

  private applyGradients(gradients: CNNParameters, batchSize: number): void {
    const gradientRows = parameterRows(gradients)
    const rows = parameterRows(this.parameters)
    const norm = Math.sqrt(gradientRows.reduce(
      (sum, row) => sum + row.reduce((total, value) => total + (value / batchSize) ** 2, 0), 0
    ))
    if (!Number.isFinite(norm)) throw new Error('Training diverged. Try a lower learning rate.')
    const factor = Math.min(1, 5 / Math.max(norm, Number.EPSILON)) / batchSize
    for (let row = 0; row < rows.length; row++) {
      for (let column = 0; column < rows[row].length; column++) {
        const next = rows[row][column] - this.config.learningRate * factor * gradientRows[row][column]
        if (!Number.isFinite(next)) throw new Error('Training diverged. Try a lower learning rate.')
        rows[row][column] = next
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
        const batch = order.slice(start, start + this.config.batchSize)
        const gradients = this.emptyParameters()
        for (const index of batch) this.accumulateGradients(this.config.train[index], gradients)
        this.applyGradients(gradients, batch.length)
      }
      const train = this.evaluate(this.config.train)
      const test = this.evaluate(this.config.test)
      this.state = {
        epoch: this.state.epoch + 1,
        trainLoss: train.loss,
        testLoss: test.loss,
        trainAccuracy: train.accuracy,
        testAccuracy: test.accuracy,
        trainHistory: [...this.state.trainHistory, train.loss],
        testHistory: [...this.state.testHistory, test.loss],
      }
    } catch (error) {
      this.parameters = previousParameters
      this.rngState = previousRngState
      throw error
    }
  }

  getState(): CNNState {
    return { ...this.state, trainHistory: [...this.state.trainHistory], testHistory: [...this.state.testHistory] }
  }

  parameterCount(): number {
    return parameterRows(this.parameters).reduce((sum, row) => sum + row.length, 0)
  }

  createSnapshot(): CNNSnapshot {
    return { config: this.config, parameters: cloneParameters(this.parameters), rngState: this.rngState, state: this.getState() }
  }

  static fromSnapshot(snapshot: CNNSnapshot): CNNEngine {
    const engine = new CNNEngine(snapshot.config)
    engine.parameters = cloneParameters(snapshot.parameters)
    engine.rngState = snapshot.rngState
    engine.state = {
      ...snapshot.state,
      trainHistory: [...snapshot.state.trainHistory],
      testHistory: [...snapshot.state.testHistory],
    }
    return engine
  }

  _debugGradients(sample: AutoencoderSample): CNNParameters {
    validateInput(sample.input)
    classIndex(sample, this.classes)
    const gradients = this.emptyParameters()
    this.accumulateGradients(sample, gradients)
    return gradients
  }
}
