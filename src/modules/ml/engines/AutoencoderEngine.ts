import { AUTOENCODER_PIXELS, type AutoencoderSample } from '../data/autoencoderDataset'

export interface AutoencoderConfig {
  train: AutoencoderSample[]
  test: AutoencoderSample[]
  latentSize: number
  learningRate: number
  seed: number
  batchSize: number
  maxEpochs: number
}

export interface AutoencoderParameters {
  weights: number[][][]
  biases: number[][]
}

export interface AutoencoderState {
  epoch: number
  trainLoss: number
  testLoss: number
  trainHistory: number[]
  testHistory: number[]
}

export interface AutoencoderSnapshot {
  config: AutoencoderConfig
  parameters: AutoencoderParameters
  rngState: number
  state: AutoencoderState
}

const HIDDEN_UNITS = 16
const zeros = (size: number) => new Array<number>(size).fill(0)
const sigmoid = (value: number) => 1 / (1 + Math.exp(-value))

function cloneParameters(parameters: AutoencoderParameters): AutoencoderParameters {
  return {
    weights: parameters.weights.map((layer) => layer.map((row) => [...row])),
    biases: parameters.biases.map((layer) => [...layer]),
  }
}

function parameterRows(parameters: AutoencoderParameters): number[][] {
  return [...parameters.weights.flat(), ...parameters.biases]
}

function validatePixels(pixels: number[]): void {
  if (pixels.length !== AUTOENCODER_PIXELS || pixels.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new Error('Each image must contain 64 finite pixel values between 0 and 1.')
  }
}

export class AutoencoderEngine {
  private readonly config: AutoencoderConfig
  private parameters: AutoencoderParameters
  private rngState: number
  private state: AutoencoderState

  constructor(config: AutoencoderConfig) {
    if (!Number.isInteger(config.latentSize) || config.latentSize < 2 || config.latentSize > 6) {
      throw new Error('The bottleneck must contain between 2 and 6 units.')
    }
    if (!Number.isFinite(config.learningRate) || config.learningRate <= 0 || config.learningRate > 1) {
      throw new Error('Learning rate must be greater than 0 and at most 1.')
    }
    if (!Number.isInteger(config.seed) || config.seed < 0 || config.seed > 4294967295 ||
        !Number.isInteger(config.batchSize) || config.batchSize < 1 ||
        !Number.isInteger(config.maxEpochs) || config.maxEpochs < 1) {
      throw new Error('Seed, batch size, or epoch limit is invalid.')
    }
    if (!config.train.length || !config.test.length) throw new Error('Training and test images are required.')
    for (const sample of [...config.train, ...config.test]) {
      validatePixels(sample.input)
      validatePixels(sample.clean)
    }
    this.config = config
    this.rngState = config.seed >>> 0
    this.parameters = this.initializeParameters()
    this.rngState = (config.seed ^ 0x9e3779b9) >>> 0
    const trainLoss = this.evaluate(config.train)
    const testLoss = this.evaluate(config.test)
    this.state = { epoch: 0, trainLoss, testLoss, trainHistory: [trainLoss], testHistory: [testLoss] }
  }

  private random(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0
    return this.rngState / 4294967296
  }

  private dimensions(): number[] {
    return [AUTOENCODER_PIXELS, HIDDEN_UNITS, this.config.latentSize, HIDDEN_UNITS, AUTOENCODER_PIXELS]
  }

  private initializeParameters(): AutoencoderParameters {
    const dimensions = this.dimensions()
    const weights = dimensions.slice(1).map((outputSize, layer) => {
      const inputSize = dimensions[layer]
      const scale = Math.sqrt(6 / (inputSize + outputSize))
      return Array.from({ length: outputSize }, () =>
        Array.from({ length: inputSize }, () => (this.random() * 2 - 1) * scale))
    })
    return { weights, biases: dimensions.slice(1).map(zeros) }
  }

  private emptyParameters(): AutoencoderParameters {
    return {
      weights: this.parameters.weights.map((layer) => layer.map((row) => zeros(row.length))),
      biases: this.parameters.biases.map((layer) => zeros(layer.length)),
    }
  }

  private layer(input: number[], index: number): number[] {
    return this.parameters.weights[index].map((weights, neuron) => {
      let sum = this.parameters.biases[index][neuron]
      for (let i = 0; i < input.length; i++) sum += weights[i] * input[i]
      if (!Number.isFinite(sum)) throw new Error('The autoencoder produced a non-finite value.')
      const output = index === 3 ? sigmoid(sum) : Math.tanh(sum)
      if (!Number.isFinite(output)) throw new Error('The autoencoder produced a non-finite value.')
      return output
    })
  }

  encode(input: number[]): number[] {
    validatePixels(input)
    return this.layer(this.layer(input, 0), 1)
  }

  decode(latent: number[]): number[] {
    if (latent.length !== this.config.latentSize ||
        latent.some((value) => !Number.isFinite(value) || value < -1 || value > 1)) {
      throw new Error('Bottleneck values must be finite and between -1 and 1.')
    }
    return this.layer(this.layer(latent, 2), 3)
  }

  reconstruct(input: number[]): number[] {
    return this.decode(this.encode(input))
  }

  sampleLoss(sample: AutoencoderSample): number {
    validatePixels(sample.clean)
    const output = this.reconstruct(sample.input)
    return output.reduce((sum, value, index) => sum + (value - sample.clean[index]) ** 2, 0) / AUTOENCODER_PIXELS
  }

  private evaluate(samples: AutoencoderSample[]): number {
    const loss = samples.reduce((sum, sample) => sum + this.sampleLoss(sample), 0) / samples.length
    if (!Number.isFinite(loss)) throw new Error('Training produced a non-finite loss.')
    return loss
  }

  private accumulateGradients(sample: AutoencoderSample, gradients: AutoencoderParameters): void {
    const activations = [sample.input]
    for (let layer = 0; layer < this.parameters.weights.length; layer++) {
      activations.push(this.layer(activations[layer], layer))
    }
    const output = activations[4]
    let delta = output.map((value, index) =>
      2 * (value - sample.clean[index]) * value * (1 - value) / AUTOENCODER_PIXELS)
    for (let layer = this.parameters.weights.length - 1; layer >= 0; layer--) {
      const previousGradient = zeros(activations[layer].length)
      for (let neuron = 0; neuron < delta.length; neuron++) {
        gradients.biases[layer][neuron] += delta[neuron]
        for (let input = 0; input < activations[layer].length; input++) {
          gradients.weights[layer][neuron][input] += delta[neuron] * activations[layer][input]
          previousGradient[input] += delta[neuron] * this.parameters.weights[layer][neuron][input]
        }
      }
      if (layer > 0) {
        delta = previousGradient.map((value, index) => value * (1 - activations[layer][index] ** 2))
      }
    }
  }

  private applyGradients(gradients: AutoencoderParameters, batchSize: number): void {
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

  getState(): AutoencoderState {
    return { ...this.state, trainHistory: [...this.state.trainHistory], testHistory: [...this.state.testHistory] }
  }

  parameterCount(): number {
    return parameterRows(this.parameters).reduce((sum, row) => sum + row.length, 0)
  }

  createSnapshot(): AutoencoderSnapshot {
    return { config: this.config, parameters: cloneParameters(this.parameters), rngState: this.rngState, state: this.getState() }
  }

  static fromSnapshot(snapshot: AutoencoderSnapshot): AutoencoderEngine {
    const engine = new AutoencoderEngine(snapshot.config)
    engine.parameters = cloneParameters(snapshot.parameters)
    engine.rngState = snapshot.rngState
    engine.state = {
      ...snapshot.state,
      trainHistory: [...snapshot.state.trainHistory],
      testHistory: [...snapshot.state.testHistory],
    }
    return engine
  }

  _debugGradients(sample: AutoencoderSample): AutoencoderParameters {
    validatePixels(sample.input)
    validatePixels(sample.clean)
    const gradients = this.emptyParameters()
    this.accumulateGradients(sample, gradients)
    return gradients
  }
}
