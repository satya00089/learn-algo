import type { DataPoint } from '../types'

/**
 * Neural Network (Multi-Layer Perceptron) Engine
 * Configurable hidden layers with binary classification or regression.
 * Manual forward pass and mini-batch backpropagation.
 */

export type ActivationFunction = 'relu' | 'tanh' | 'sigmoid' | 'linear'
export type RegularizationType = 'none' | 'l1' | 'l2'
export type NeuralNetworkProblem = 'classification' | 'regression'
export type NeuralNetworkFeature = 'x' | 'y' | 'x2' | 'y2' | 'xy' | 'sinX' | 'sinY'
export type NeuralNetworkStopReason = 'converged' | 'limit' | 'error' | null

export const NEURAL_NETWORK_FEATURES: { id: NeuralNetworkFeature; label: string }[] = [
  { id: 'x', label: 'x₁' },
  { id: 'y', label: 'x₂' },
  { id: 'x2', label: 'x₁²' },
  { id: 'y2', label: 'x₂²' },
  { id: 'xy', label: 'x₁ × x₂' },
  { id: 'sinX', label: 'sin(x₁)' },
  { id: 'sinY', label: 'sin(x₂)' },
]

function featureValue(feature: NeuralNetworkFeature, x: number, y: number): number {
  switch (feature) {
    case 'x': return x
    case 'y': return y
    case 'x2': return x * x
    case 'y2': return y * y
    case 'xy': return x * y
    case 'sinX': return Math.sin(x)
    case 'sinY': return Math.sin(y)
  }
}

export interface NeuralNetworkConfig {
  points: DataPoint[] // training points
  testPoints?: DataPoint[] // held-out points, evaluated but never trained on
  problem?: NeuralNetworkProblem
  features?: NeuralNetworkFeature[]
  batchSize?: number
  hiddenLayers: number[] // neuron count per hidden layer, e.g. [4, 2]
  activation: ActivationFunction // applied uniformly to all hidden layers
  learningRate: number
  regularization: RegularizationType
  regularizationRate: number
  maxEpochs: number
  convergenceThreshold: number
  seed?: number
  initialWeights?: number[][][] // [transition][neuronIndex][inputIndex] — override for tests
  initialBiases?: number[][] // [transition][neuronIndex]
}

export interface NeuralNetworkLayerState {
  neuronCount: number
  activation: ActivationFunction
  weights: number[][] // [neuronIndex][inputIndex]; [] for the input pseudo-layer
  biases: number[] // []  for the input pseudo-layer
}

export interface NeuralNetworkState {
  layers: NeuralNetworkLayerState[] // input + hidden* + output
  epoch: number
  loss: number // training data loss, excluding the regularization penalty
  accuracy: number
  testLoss: number | null
  testAccuracy: number | null
  isConverged: boolean
  stopReason: NeuralNetworkStopReason
  error: string | null
  lossHistory: number[]
  accuracyHistory: number[]
  testLossHistory: Array<number | null>
  predictions: number[]
  probabilities: number[]
}

export interface NeuralNetworkSnapshot {
  config: NeuralNetworkConfig
  weights: number[][][]
  biases: number[][]
  rngState: number
  state: NeuralNetworkState
}

/** Cross-entropy for one point, computed from the logit so it stays accurate when sigmoid saturates. */
function logisticLoss(label: number, logit: number): number {
  return Math.max(label === 1 ? -logit : logit, 0) + Math.log1p(Math.exp(-Math.abs(logit)))
}

interface EpochEvaluation {
  predictions: number[]
  probabilities: number[]
  loss: number
  accuracy: number
  testEval: { loss: number; accuracy: number } | null
}

export class NeuralNetworkEngine {
  private config: NeuralNetworkConfig
  private weights: number[][][] = [] // [transition][neuronIndex][inputIndex]
  private biases: number[][] = [] // [transition][neuronIndex]
  private rngState: number
  private state: NeuralNetworkState

  constructor(config: NeuralNetworkConfig) {
    if (config.points.length === 0) throw new Error('Training data must not be empty.')
    if (config.features?.length === 0) {
      throw new Error('Select at least one input feature.')
    }
    if (config.batchSize !== undefined && (!Number.isInteger(config.batchSize) || config.batchSize < 1)) {
      throw new Error('Batch size must be a positive integer.')
    }
    for (const point of [...config.points, ...(config.testPoints ?? [])]) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.label)) {
        throw new TypeError('Every data point must have finite coordinates and a target.')
      }
      if ((config.problem ?? 'classification') === 'classification' && point.label !== 0 && point.label !== 1) {
        throw new Error('Classification targets must be 0 or 1.')
      }
    }
    this.config = config
    this.rngState = (config.seed ?? 42) >>> 0
    this.initializeParams()
    this.state = this.initializeState()
  }

  /**
   * Layer sizes including selected inputs and the single output neuron.
   */
  private getLayerSizes(): number[] {
    return [(this.config.features ?? ['x', 'y']).length, ...this.config.hiddenLayers, 1]
  }

  /**
   * Small seeded LCG, same style as TSNEEngine's PCA-init RNG — deterministic,
   * reproducible across reset()/tests without a shared RNG module.
   */
  /** Output layer activation: linear for regression, sigmoid for classification. */
  private outputActivation(): ActivationFunction {
    return this.config.problem === 'regression' ? 'linear' : 'sigmoid'
  }

  private nextRandom(): number {
    this.rngState = Math.trunc(this.rngState * 1664525 + 1013904223) >>> 0
    return this.rngState / 0x100000000
  }

  private initializeParams(): void {
    if (this.config.initialWeights && this.config.initialBiases) {
      this.weights = this.config.initialWeights.map((layer) => layer.map((row) => [...row]))
      this.biases = this.config.initialBiases.map((layer) => [...layer])
      return
    }

    const layerSizes = this.getLayerSizes()
    const weights: number[][][] = []
    const biases: number[][] = []

    for (let l = 0; l < layerSizes.length - 1; l++) {
      const fanIn = layerSizes[l]
      const fanOut = layerSizes[l + 1]
      const isOutputTransition = l === layerSizes.length - 2
      const targetActivation = isOutputTransition
        ? this.outputActivation()
        : this.config.activation
      // He init for ReLU hidden layers (breaks symmetry, accounts for the "dead" negative half);
      // Xavier/Glorot otherwise, including the output layer.
      const limit =
        targetActivation === 'relu' ? Math.sqrt(6 / fanIn) : Math.sqrt(6 / (fanIn + fanOut))

      const layerWeights: number[][] = []
      for (let j = 0; j < fanOut; j++) {
        const row: number[] = []
        for (let i = 0; i < fanIn; i++) {
          row.push((this.nextRandom() * 2 - 1) * limit)
        }
        layerWeights.push(row)
      }
      weights.push(layerWeights)
      biases.push(new Array(fanOut).fill(0))
    }

    this.weights = weights
    this.biases = biases
  }

  private activate(fn: ActivationFunction | 'sigmoid', z: number): number {
    switch (fn) {
      case 'relu':
        return Math.max(0, z)
      case 'tanh':
        return Math.tanh(z)
      case 'sigmoid':
        return 1 / (1 + Math.exp(-z))
      case 'linear':
      default:
        return z
    }
  }

  private activateDerivative(fn: ActivationFunction | 'sigmoid', z: number, a: number): number {
    switch (fn) {
      case 'relu':
        return z > 0 ? 1 : 0
      case 'tanh':
        return 1 - a * a
      case 'sigmoid':
        return a * (1 - a)
      case 'linear':
      default:
        return 1
    }
  }

  /**
   * Forward pass for a single point. Returns per-layer activations (index 0 = input,
   * last index = output) and pre-activations (zs; zs[0] is unused/empty).
   */
  private forwardPass(x: number, y: number): { activations: number[][]; zs: number[][] } {
    const activations: number[][] = [
      (this.config.features ?? ['x', 'y']).map((feature) => featureValue(feature, x, y)),
    ]
    const zs: number[][] = [[]]
    const numTransitions = this.weights.length

    for (let l = 0; l < numTransitions; l++) {
      const prevA = activations[l]
      const fn = l === numTransitions - 1
        ? this.outputActivation()
        : this.config.activation
      const w = this.weights[l]
      const b = this.biases[l]
      const z: number[] = []
      const a: number[] = []

      for (let j = 0; j < w.length; j++) {
        let sum = b[j]
        for (let i = 0; i < prevA.length; i++) {
          sum += w[j][i] * prevA[i]
        }
        z.push(sum)
        a.push(this.activate(fn, sum))
      }

      zs.push(z)
      activations.push(a)
    }

    return { activations, zs }
  }

  /**
   * Predicted class probability or continuous regression value at (x, y).
   */
  public getOutputAt(x: number, y: number): number {
    const { activations } = this.forwardPass(x, y)
    return activations[activations.length - 1][0]
  }

  public getProbabilityAt(x: number, y: number): number {
    return this.getOutputAt(x, y)
  }

  /**
   * Public method exposing every layer's activations at (x, y) — used to render
   * each hidden neuron's own mini decision-pattern tile in the network diagram.
   * activations[0] contains the selected input features; activations[last] is
   * the value returned by getOutputAt.
   */
  public getActivationsAt(x: number, y: number): number[][] {
    return this.forwardPass(x, y).activations
  }

  private predictForPoints(points: DataPoint[]): { predictions: number[]; probabilities: number[]; logits: number[] } {
    const predictions: number[] = []
    const probabilities: number[] = []
    const logits: number[] = []

    for (const point of points) {
      const { activations, zs } = this.forwardPass(point.x, point.y)
      const prob = activations.at(-1)?.[0] ?? 0
      probabilities.push(prob)
      logits.push(zs.at(-1)?.[0] ?? 0)
      const classLabel = prob >= 0.5 ? 1 : 0
      predictions.push(this.config.problem === 'regression' ? prob : classLabel)
    }

    return { predictions, probabilities, logits }
  }

  /**
   * Mean binary cross-entropy or half squared error, excluding regularization.
   */
  private calculateLossForPoints(points: DataPoint[], probabilities: number[], logits: number[]): number {
    const m = points.length
    if (m === 0) return 0
    let cost = 0

    for (let i = 0; i < m; i++) {
      const label = points[i].label ?? 0
      const h = probabilities[i]
      // Logit-space cross-entropy stays accurate when sigmoid rounds to 0 or 1.
      cost += this.config.problem === 'regression'
        ? 0.5 * (h - label) ** 2
        : logisticLoss(label, logits[i])
    }

    return cost / m
  }

  private calculateAccuracyForPoints(points: DataPoint[], predictions: number[]): number {
    if (points.length === 0) return 0
    let correct = 0
    for (let i = 0; i < points.length; i++) {
      if (predictions[i] === (points[i].label ?? 0)) correct++
    }
    return correct / points.length
  }

  private evaluate(points: DataPoint[]): { loss: number; accuracy: number } {
    const { predictions, probabilities, logits } = this.predictForPoints(points)
    return {
      loss: this.calculateLossForPoints(points, probabilities, logits),
      accuracy: this.calculateAccuracyForPoints(points, predictions),
    }
  }

  /**
   * Compute average gradients for a batch without mutating the weights.
   */
  private computeGradients(points: DataPoint[] = this.config.points): { dW: number[][][]; dB: number[][] } {
    const dW: number[][][] = this.weights.map((layer) => layer.map((row) => row.map(() => 0)))
    const dB: number[][] = this.biases.map((layer) => layer.map(() => 0))

    for (const point of points) {
      this.accumulatePointGradients(point, dW, dB)
    }
    this.averageGradients(dW, dB, points.length)
    return { dW, dB }
  }

  /** Backpropagate one point and add its gradients into dW and dB. */
  private accumulatePointGradients(point: DataPoint, dW: number[][][], dB: number[][]): void {
    const numTransitions = this.weights.length
    const { activations, zs } = this.forwardPass(point.x, point.y)
    const label = point.label ?? 0

    // Sigmoid + BCE and linear + half squared error both give output - target.
    let delta: number[] = [activations[numTransitions][0] - label]
    for (let l = numTransitions - 1; l >= 0; l--) {
      const prevA = activations[l]
      const w = this.weights[l]
      for (let j = 0; j < w.length; j++) {
        for (let i = 0; i < prevA.length; i++) {
          dW[l][j][i] += delta[j] * prevA[i]
        }
        dB[l][j] += delta[j]
      }
      if (l > 0) {
        delta = this.propagateDelta(w, delta, zs[l], prevA)
      }
    }
  }

  private propagateDelta(w: number[][], delta: number[], z: number[], prevA: number[]): number[] {
    const nextDelta: number[] = new Array(prevA.length).fill(0)
    for (let i = 0; i < prevA.length; i++) {
      let sum = 0
      for (let j = 0; j < w.length; j++) {
        sum += w[j][i] * delta[j]
      }
      nextDelta[i] = sum * this.activateDerivative(this.config.activation, z[i], prevA[i])
    }
    return nextDelta
  }

  /** Divide by the batch size and add the regularization term to the weight gradients. */
  private averageGradients(dW: number[][][], dB: number[][], m: number): void {
    for (let l = 0; l < this.weights.length; l++) {
      for (let j = 0; j < dW[l].length; j++) {
        for (let i = 0; i < dW[l][j].length; i++) {
          dW[l][j][i] = dW[l][j][i] / m + this.regularizationTerm(this.weights[l][j][i])
        }
        dB[l][j] /= m
      }
    }
  }

  private regularizationTerm(weight: number): number {
    const { regularization, regularizationRate } = this.config
    if (regularization === 'l2') return regularizationRate * weight
    if (regularization === 'l1') return regularizationRate * Math.sign(weight)
    return 0
  }

  private initializeState(): NeuralNetworkState {
    const { predictions, probabilities, logits } = this.predictForPoints(this.config.points)
    const loss = this.calculateLossForPoints(this.config.points, probabilities, logits)
    const accuracy = this.calculateAccuracyForPoints(this.config.points, predictions)
    const testPoints = this.config.testPoints ?? []
    const testEval = testPoints.length > 0 ? this.evaluate(testPoints) : null

    return {
      layers: this.buildLayerStates(),
      epoch: 0,
      loss,
      accuracy,
      testLoss: testEval?.loss ?? null,
      testAccuracy: testEval?.accuracy ?? null,
      isConverged: false,
      stopReason: null,
      error: null,
      lossHistory: [loss],
      accuracyHistory: [accuracy],
      testLossHistory: [testEval?.loss ?? null],
      predictions,
      probabilities,
    }
  }

  private buildLayerStates(): NeuralNetworkLayerState[] {
    const layerSizes = this.getLayerSizes()
    const layers: NeuralNetworkLayerState[] = [
      { neuronCount: layerSizes[0], activation: 'linear', weights: [], biases: [] },
    ]

    for (let l = 0; l < this.weights.length; l++) {
      const isOutput = l === this.weights.length - 1
      layers.push({
        neuronCount: layerSizes[l + 1],
        activation: isOutput
          ? this.outputActivation()
          : this.config.activation,
        weights: this.weights[l].map((row) => [...row]),
        biases: [...this.biases[l]],
      })
    }

    return layers
  }

  /** Perform one epoch over the training set, including any partial final batch. */
  step(): void {
    if (this.state.stopReason) return
    if (this.state.epoch >= this.config.maxEpochs) {
      this.state.stopReason = 'limit'
      return
    }

    const previousWeights = this.weights.map((layer) => layer.map((row) => [...row]))
    const previousBiases = this.biases.map((layer) => [...layer])
    const previousRngState = this.rngState
    const evaluation = this.trainEpoch() ? this.evaluateCurrent() : null
    if (!evaluation) {
      this.weights = previousWeights
      this.biases = previousBiases
      this.rngState = previousRngState
      this.state.stopReason = 'error'
      this.state.error = 'Training diverged. Try a lower learning rate or regularization rate.'
      return
    }
    this.commitEpoch(evaluation)
  }

  /** One pass over the (optionally shuffled) training set in mini-batches. Returns false if weights diverge. */
  private trainEpoch(): boolean {
    const batchSize = Math.min(this.config.batchSize ?? this.config.points.length, this.config.points.length)
    const points = this.shuffledPoints(batchSize)
    for (let start = 0; start < points.length; start += batchSize) {
      const { dW, dB } = this.computeGradients(points.slice(start, start + batchSize))
      if (!this.applyUpdate(dW, dB)) return false
    }
    return true
  }

  private shuffledPoints(batchSize: number): DataPoint[] {
    const points = [...this.config.points]
    if (batchSize < points.length) {
      for (let i = points.length - 1; i > 0; i--) {
        const j = Math.floor(this.nextRandom() * (i + 1))
        ;[points[i], points[j]] = [points[j], points[i]]
      }
    }
    return points
  }

  /** Gradient descent step; returns false if any new parameter is not finite. */
  private applyUpdate(dW: number[][][], dB: number[][]): boolean {
    for (let l = 0; l < this.weights.length; l++) {
      for (let j = 0; j < this.weights[l].length; j++) {
        for (let i = 0; i < this.weights[l][j].length; i++) {
          const next = this.weights[l][j][i] - this.config.learningRate * dW[l][j][i]
          if (!Number.isFinite(next)) return false
          this.weights[l][j][i] = next
        }
        const nextBias = this.biases[l][j] - this.config.learningRate * dB[l][j]
        if (!Number.isFinite(nextBias)) return false
        this.biases[l][j] = nextBias
      }
    }
    return true
  }

  /** Metrics after an epoch; null if the loss is not finite. */
  private evaluateCurrent(): EpochEvaluation | null {
    const { predictions, probabilities, logits } = this.predictForPoints(this.config.points)
    const loss = this.calculateLossForPoints(this.config.points, probabilities, logits)
    const accuracy = this.calculateAccuracyForPoints(this.config.points, predictions)
    const testPoints = this.config.testPoints ?? []
    const testEval = testPoints.length > 0 ? this.evaluate(testPoints) : null
    if (!Number.isFinite(loss) || (testEval && !Number.isFinite(testEval.loss))) return null
    return { predictions, probabilities, loss, accuracy, testEval }
  }

  private commitEpoch({ predictions, probabilities, loss, accuracy, testEval }: EpochEvaluation): void {
    const lossDifference = Math.abs(this.state.loss - loss)

    this.state.layers = this.buildLayerStates()
    this.state.loss = loss
    this.state.accuracy = accuracy
    this.state.testLoss = testEval?.loss ?? null
    this.state.testAccuracy = testEval?.accuracy ?? null
    this.state.predictions = predictions
    this.state.probabilities = probabilities
    this.state.lossHistory.push(loss)
    this.state.accuracyHistory.push(accuracy)
    this.state.testLossHistory.push(testEval?.loss ?? null)
    this.state.epoch++

    if (lossDifference < this.config.convergenceThreshold) {
      this.state.isConverged = true
      this.state.stopReason = 'converged'
    } else if (this.state.epoch >= this.config.maxEpochs) {
      this.state.stopReason = 'limit'
    }
  }

  run(): void {
    while (!this.state.stopReason) {
      this.step()
    }
  }

  reset(): void {
    this.rngState = (this.config.seed ?? 42) >>> 0
    this.initializeParams()
    this.state = this.initializeState()
  }

  getState(): NeuralNetworkState {
    return {
      layers: this.state.layers.map((layer) => ({
        ...layer,
        weights: layer.weights.map((row) => [...row]),
        biases: [...layer.biases],
      })),
      epoch: this.state.epoch,
      loss: this.state.loss,
      accuracy: this.state.accuracy,
      testLoss: this.state.testLoss,
      testAccuracy: this.state.testAccuracy,
      isConverged: this.state.isConverged,
      stopReason: this.state.stopReason,
      error: this.state.error,
      lossHistory: [...this.state.lossHistory],
      accuracyHistory: [...this.state.accuracyHistory],
      testLossHistory: [...this.state.testLossHistory],
      predictions: [...this.state.predictions],
      probabilities: [...this.state.probabilities],
    }
  }

  updateConfig(config: Partial<NeuralNetworkConfig>): void {
    this.config = { ...this.config, ...config }
    this.reset()
  }

  updateLearningRate(learningRate: number): void {
    if (!Number.isFinite(learningRate) || learningRate <= 0) {
      throw new Error('Learning rate must be a positive finite number.')
    }
    this.config = { ...this.config, learningRate }
    if (this.state.stopReason !== 'limit') {
      this.state.stopReason = null
      this.state.isConverged = false
      this.state.error = null
    }
  }

  setParameter(layerIndex: number, neuronIndex: number, inputIndex: number | null, value: number): void {
    const transition = layerIndex - 1
    const row = this.weights[transition]?.[neuronIndex]
    if (!row || (inputIndex !== null && (inputIndex < 0 || inputIndex >= row.length))) {
      throw new Error('The selected network parameter no longer exists.')
    }
    if (!Number.isFinite(value)) throw new Error('Enter a finite number.')

    const previous = inputIndex === null ? this.biases[transition][neuronIndex] : row[inputIndex]
    if (inputIndex === null) this.biases[transition][neuronIndex] = value
    else row[inputIndex] = value

    const { predictions, probabilities, logits } = this.predictForPoints(this.config.points)
    const loss = this.calculateLossForPoints(this.config.points, probabilities, logits)
    const accuracy = this.calculateAccuracyForPoints(this.config.points, predictions)
    const testPoints = this.config.testPoints ?? []
    const testEval = testPoints.length ? this.evaluate(testPoints) : null
    if (!Number.isFinite(loss) || (testEval && !Number.isFinite(testEval.loss))) {
      if (inputIndex === null) this.biases[transition][neuronIndex] = previous
      else row[inputIndex] = previous
      throw new Error('That value makes the model numerically unstable.')
    }

    this.state.layers = this.buildLayerStates()
    this.state.predictions = predictions
    this.state.probabilities = probabilities
    this.state.loss = loss
    this.state.accuracy = accuracy
    this.state.testLoss = testEval?.loss ?? null
    this.state.testAccuracy = testEval?.accuracy ?? null
    this.state.lossHistory[this.state.lossHistory.length - 1] = loss
    this.state.accuracyHistory[this.state.accuracyHistory.length - 1] = accuracy
    this.state.testLossHistory[this.state.testLossHistory.length - 1] = testEval?.loss ?? null
    if (this.state.stopReason !== 'limit') {
      this.state.stopReason = null
      this.state.isConverged = false
      this.state.error = null
    }
  }

  /**
   * Decision boundary via marching squares, reused verbatim from
   * LogisticRegressionEngine.getDecisionBoundary — generalizes unchanged since it
   * only depends on a scalar probability field, here produced by the full MLP
   * forward pass instead of a single sigmoid(z).
   */
  getDecisionBoundary(
    xRange: [number, number],
    yRange: [number, number],
    resolution: number = 50
  ): { grid: number[][]; points: Array<{ x: number; y: number }> } {
    const boundaryPoints: Array<{ x: number; y: number }> = []
    const xStep = (xRange[1] - xRange[0]) / resolution
    const yStep = (yRange[1] - yRange[0]) / resolution

    const grid: number[][] = []
    for (let xi = 0; xi <= resolution; xi++) {
      grid[xi] = []
      for (let yi = 0; yi <= resolution; yi++) {
        const x = xRange[0] + xi * xStep
        const y = yRange[0] + yi * yStep
        grid[xi][yi] = this.getProbabilityAt(x, y)
      }
    }

    const threshold = 0.5
    for (let xi = 0; xi < resolution; xi++) {
      for (let yi = 0; yi < resolution; yi++) {
        const x = xRange[0] + xi * xStep
        const y = yRange[0] + yi * yStep

        const p00 = grid[xi][yi]
        const p10 = grid[xi + 1][yi]
        const p01 = grid[xi][yi + 1]
        const p11 = grid[xi + 1][yi + 1]

        const hasContour =
          (p00 < threshold && (p10 >= threshold || p01 >= threshold || p11 >= threshold)) ||
          (p00 >= threshold && (p10 < threshold || p01 < threshold || p11 < threshold))

        if (hasContour) {
          let boundaryX = x + xStep / 2
          let boundaryY = y + yStep / 2

          if (p00 < threshold !== p10 < threshold) {
            const t = (threshold - p00) / (p10 - p00)
            boundaryX = x + t * xStep
            boundaryY = y
          } else if (p00 < threshold !== p01 < threshold) {
            const t = (threshold - p00) / (p01 - p00)
            boundaryX = x
            boundaryY = y + t * yStep
          }

          boundaryPoints.push({ x: boundaryX, y: boundaryY })
        }
      }
    }

    return { grid, points: boundaryPoints }
  }

  /**
   * Capture a serializable snapshot so training can resume in a Web Worker.
   */
  createSnapshot(): NeuralNetworkSnapshot {
    return {
      config: {
        ...this.config,
        points: this.config.points.map((p) => ({ ...p })),
        testPoints: this.config.testPoints?.map((p) => ({ ...p })),
      },
      weights: this.weights.map((layer) => layer.map((row) => [...row])),
      biases: this.biases.map((layer) => [...layer]),
      rngState: this.rngState,
      state: this.getState(),
    }
  }

  static fromSnapshot(snapshot: NeuralNetworkSnapshot): NeuralNetworkEngine {
    const engine = new NeuralNetworkEngine({
      ...snapshot.config,
      initialWeights: snapshot.weights,
      initialBiases: snapshot.biases,
    })
    engine.config = snapshot.config
    engine.rngState = snapshot.rngState
    engine.state = {
      ...snapshot.state,
      layers: snapshot.state.layers.map((layer) => ({
        ...layer,
        weights: layer.weights.map((row) => [...row]),
        biases: [...layer.biases],
      })),
      lossHistory: [...snapshot.state.lossHistory],
      accuracyHistory: [...snapshot.state.accuracyHistory],
      testLossHistory: [...snapshot.state.testLossHistory],
      predictions: [...snapshot.state.predictions],
      probabilities: [...snapshot.state.probabilities],
    }
    return engine
  }

  /**
   * Debug-only accessor for the numerical-gradient-check test — returns the
   * analytic gradients computed by one backprop pass without applying them.
   */
  _debugGetGradients(): { dW: number[][][]; dB: number[][] } {
    return this.computeGradients()
  }
}
