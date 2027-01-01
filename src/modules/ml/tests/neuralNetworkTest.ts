/**
 * Manual verification script for NeuralNetworkEngine — backprop correctness
 * (hand-computed forward pass + numerical gradient check), training sanity
 * across all four toy datasets, and a regularization sanity check.
 *
 * Run with: npm run test:neural-network
 */

import {
  NEURAL_NETWORK_FEATURES,
  NeuralNetworkEngine,
  type NeuralNetworkConfig,
  type NeuralNetworkFeature,
} from '../engines/NeuralNetworkEngine'
import { generateNeuralNetworkDataset, splitTrainTest } from '../algorithms/neuralNetworkDatasets'
import type { DataPoint } from '../types'
import type { NeuralNetworkDatasetType } from '../algorithms/neuralNetworkDatasets'
import type { NeuralNetworkWorkerRequest, NeuralNetworkWorkerResponse } from '../workers/neuralNetworkRunWorker'

let failures = 0

/** Penalty contribution of one weight for the selected regularization (checked against the engine's formula). */
function penaltyFor(regularization: string, weight: number): number {
  if (regularization === 'l1') return Math.abs(weight)
  if (regularization === 'l2') return weight * weight / 2
  return 0
}

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`  ✅ ${message}`)
  } else {
    console.log(`  ❌ ${message}`)
    failures++
  }
}

console.log('=== Neural Network Engine Tests ===\n')

// ---------------------------------------------------------------------------
// Test 1: Hand-computed forward pass
// 2 inputs -> 1 ReLU hidden neuron -> 1 sigmoid output, fixed weights.
// ---------------------------------------------------------------------------
console.log('Test 1: Hand-computed forward pass')
{
  const point: DataPoint = { x: 1, y: 2, label: 1 }
  const initialWeights = [
    [[0.5, -0.25]], // hidden neuron: w1=0.5, w2=-0.25
    [[2]], // output neuron: w=2 (single input from hidden neuron)
  ]
  const initialBiases = [[0.1], [-0.3]]

  const config: NeuralNetworkConfig = {
    points: [point],
    hiddenLayers: [1],
    activation: 'relu',
    learningRate: 0.1,
    regularization: 'none',
    regularizationRate: 0,
    maxEpochs: 1000,
    convergenceThreshold: 1e-9,
    initialWeights,
    initialBiases,
  }

  const engine = new NeuralNetworkEngine(config)

  // Hand calculation:
  // hidden z = 0.5*1 + (-0.25)*2 + 0.1 = 0.5 - 0.5 + 0.1 = 0.1 -> ReLU(0.1) = 0.1
  // output z = 2*0.1 + (-0.3) = 0.2 - 0.3 = -0.1 -> sigmoid(-0.1)
  const expectedHidden = Math.max(0, 0.5 * 1 + -0.25 * 2 + 0.1)
  const expectedOutputZ = 2 * expectedHidden - 0.3
  const expectedProb = 1 / (1 + Math.exp(-expectedOutputZ))

  const actualProb = engine.getProbabilityAt(point.x, point.y)
  console.log(`  Expected probability: ${expectedProb.toFixed(9)}`)
  console.log(`  Actual probability:   ${actualProb.toFixed(9)}`)
  assert(Math.abs(actualProb - expectedProb) < 1e-9, 'Forward pass matches hand calculation')
}
console.log()

// ---------------------------------------------------------------------------
// Test 2: Numerical gradient check
// XOR corners, [2, 3, 1] network, tanh hidden activation (smooth everywhere).
// ---------------------------------------------------------------------------
console.log('Test 2: Numerical gradient check (backprop vs finite differences)')
{
  const points: DataPoint[] = [
    { x: 1, y: 1, label: 0 },
    { x: -1, y: -1, label: 0 },
    { x: 1, y: -1, label: 1 },
    { x: -1, y: 1, label: 1 },
  ]

  const initialWeights = [
    [
      [0.5, -0.3],
      [0.2, 0.4],
      [-0.6, 0.1],
    ],
    [[0.3, -0.2, 0.5]],
  ]
  const initialBiases = [[0.1, -0.1, 0.05], [0]]

  const baseConfig: NeuralNetworkConfig = {
    points,
    hiddenLayers: [3],
    activation: 'tanh',
    learningRate: 0.1,
    regularization: 'none',
    regularizationRate: 0,
    maxEpochs: 1000,
    convergenceThreshold: 1e-9,
    initialWeights,
    initialBiases,
  }

  const engine = new NeuralNetworkEngine(baseConfig)
  const { dW: analyticDW, dB: analyticDB } = engine._debugGetGradients()

  const eps = 1e-5
  let maxRelError = 0
  let checkedCount = 0

  const lossAt = (weights: number[][][], biases: number[][]): number => {
    const probeEngine = new NeuralNetworkEngine({
      ...baseConfig,
      initialWeights: weights,
      initialBiases: biases,
    })
    return probeEngine.getState().loss
  }

  const cloneWeights = () => initialWeights.map((layer) => layer.map((row) => [...row]))
  const cloneBiases = () => initialBiases.map((layer) => [...layer])

  for (let l = 0; l < initialWeights.length; l++) {
    for (let j = 0; j < initialWeights[l].length; j++) {
      for (let i = 0; i < initialWeights[l][j].length; i++) {
        const plusW = cloneWeights()
        plusW[l][j][i] += eps
        const minusW = cloneWeights()
        minusW[l][j][i] -= eps

        const lossPlus = lossAt(plusW, initialBiases)
        const lossMinus = lossAt(minusW, initialBiases)
        const numericGrad = (lossPlus - lossMinus) / (2 * eps)
        const analyticGrad = analyticDW[l][j][i]

        const relError =
          Math.abs(numericGrad - analyticGrad) / Math.max(1e-8, Math.abs(numericGrad) + Math.abs(analyticGrad))
        maxRelError = Math.max(maxRelError, relError)
        checkedCount++
      }
    }
  }

  for (let l = 0; l < initialBiases.length; l++) {
    for (let j = 0; j < initialBiases[l].length; j++) {
      const plusB = cloneBiases()
      plusB[l][j] += eps
      const minusB = cloneBiases()
      minusB[l][j] -= eps

      const lossPlus = lossAt(initialWeights, plusB)
      const lossMinus = lossAt(initialWeights, minusB)
      const numericGrad = (lossPlus - lossMinus) / (2 * eps)
      const analyticGrad = analyticDB[l][j]

      const relError =
        Math.abs(numericGrad - analyticGrad) / Math.max(1e-8, Math.abs(numericGrad) + Math.abs(analyticGrad))
      maxRelError = Math.max(maxRelError, relError)
      checkedCount++
    }
  }

  console.log(`  Checked ${checkedCount} parameters, max relative error: ${maxRelError.toExponential(4)}`)
  assert(maxRelError < 1e-4, 'All analytic gradients match numerical gradients within 1e-4')
}
console.log()

// ---------------------------------------------------------------------------
// Test 3: Monotonic loss decrease + accuracy sanity across all 4 datasets
// ---------------------------------------------------------------------------
console.log('Test 3: Training sanity across datasets')
{
  const datasetTypes: NeuralNetworkDatasetType[] = ['circle', 'xor', 'gaussian', 'spiral']

  for (const type of datasetTypes) {
    const points = generateNeuralNetworkDataset(type, { noise: 0.1, seed: 777 })
    const engine = new NeuralNetworkEngine({
      points,
      hiddenLayers: [4, 2],
      activation: 'tanh',
      learningRate: 0.5,
      regularization: 'none',
      regularizationRate: 0,
      maxEpochs: 200,
      convergenceThreshold: 1e-9,
    })

    const initialLoss = engine.getState().loss
    for (let i = 0; i < 200; i++) engine.step()
    const finalState = engine.getState()

    console.log(
      `  [${type}] loss ${initialLoss.toFixed(4)} -> ${finalState.loss.toFixed(4)}, accuracy ${(finalState.accuracy * 100).toFixed(1)}%`
    )
    assert(finalState.loss < initialLoss, `[${type}] loss decreased after 200 epochs`)
    if (type !== 'spiral') {
      assert(finalState.accuracy > 0.85, `[${type}] accuracy > 85% after 200 epochs`)
    }
  }
}
console.log()

// ---------------------------------------------------------------------------
// Test 4: Regularization sanity — L2 should shrink weights vs no regularization
// ---------------------------------------------------------------------------
console.log('Test 4: Regularization sanity (L2 shrinks weights)')
{
  const points = generateNeuralNetworkDataset('circle', { noise: 0.1, seed: 777 })

  const meanAbsWeight = (engine: NeuralNetworkEngine): number => {
    const { layers } = engine.getState()
    let sum = 0
    let count = 0
    for (const layer of layers) {
      for (const row of layer.weights) {
        for (const w of row) {
          sum += Math.abs(w)
          count++
        }
      }
    }
    return count > 0 ? sum / count : 0
  }

  const baseConfig = {
    points,
    hiddenLayers: [4, 2] as number[],
    activation: 'tanh' as const,
    learningRate: 0.5,
    maxEpochs: 200,
    convergenceThreshold: 1e-9,
  }

  const engineNone = new NeuralNetworkEngine({
    ...baseConfig,
    regularization: 'none',
    regularizationRate: 0,
  })
  for (let i = 0; i < 200; i++) engineNone.step()

  const engineL2 = new NeuralNetworkEngine({
    ...baseConfig,
    regularization: 'l2',
    regularizationRate: 0.1,
  })
  for (let i = 0; i < 200; i++) engineL2.step()

  const meanNone = meanAbsWeight(engineNone)
  const meanL2 = meanAbsWeight(engineL2)

  console.log(`  Mean |weight| (no regularization): ${meanNone.toFixed(4)}`)
  console.log(`  Mean |weight| (L2 regularization): ${meanL2.toFixed(4)}`)
  assert(meanL2 < meanNone, 'L2 regularization produces smaller mean |weight|')
}
console.log()

console.log('Test 5: Regression and selected input features')
{
  const engine = new NeuralNetworkEngine({
    points: [{ x: 2, y: -1, label: 0.4 }],
    problem: 'regression',
    features: ['x', 'y', 'x2'],
    hiddenLayers: [],
    activation: 'tanh',
    learningRate: 0.01,
    regularization: 'none',
    regularizationRate: 0,
    maxEpochs: 20,
    convergenceThreshold: 0,
    initialWeights: [[[0.1, -0.3, 0.02]]],
    initialBiases: [[0]],
  })
  const gradients = engine._debugGetGradients()
  assert(Math.abs(engine.getOutputAt(2, -1) - 0.58) < 1e-10, 'Regression uses a linear output and selected features')
  assert(Math.abs(gradients.dW[0][0][2] - 0.72) < 1e-10, 'Regression gradient includes transformed input')
  const initialLoss = engine.getState().loss
  engine.step()
  assert(engine.getState().loss < initialLoss, 'Regression training reduces squared error')
  assert(engine.getState().testLoss === null, 'Missing holdout data is not reported as training loss')
}
console.log()

console.log('Test 6: Mini-batch remainder and snapshot consistency')
{
  const engine = new NeuralNetworkEngine({
    points: Array.from({ length: 3 }, () => ({ x: 0, y: 0, label: 1 })),
    hiddenLayers: [],
    activation: 'tanh',
    learningRate: 1,
    regularization: 'none',
    regularizationRate: 0,
    batchSize: 2,
    maxEpochs: 2,
    convergenceThreshold: 0,
    initialWeights: [[[0, 0]]],
    initialBiases: [[0]],
  })
  engine.step()
  const expectedBias = 0.5 + 1 - 1 / (1 + Math.exp(-0.5))
  assert(Math.abs(engine.getState().layers[1].biases[0] - expectedBias) < 1e-10, 'Final partial batch updates the model')
  const resumed = NeuralNetworkEngine.fromSnapshot(engine.createSnapshot())
  resumed.run()
  const restored = NeuralNetworkEngine.fromSnapshot(resumed.createSnapshot())
  assert(Math.abs(restored.getProbabilityAt(0, 0) - restored.getState().probabilities[0]) < 1e-12, 'Restored model predictions match reported state')
  assert(restored.getState().stopReason === 'limit' && !restored.getState().isConverged, 'Epoch limit is not reported as convergence')
  restored.reset()
  assert(restored.getState().epoch === 0 && restored.getState().layers[1].biases[0] === 0, 'Reset after restoring returns to initial weights')
  restored.setParameter(1, 0, null, 1)
  assert(Math.abs(restored.getState().probabilities[0] - 1 / (1 + Math.exp(-1))) < 1e-12, 'Editing a bias immediately updates predictions and metrics')
  restored.step()
  restored.updateLearningRate(0.1)
  assert(restored.getState().epoch === 1, 'Changing learning rate preserves training progress')
}
console.log()

console.log('Test 7: Numerical divergence is surfaced without corrupting the model')
{
  const engine = new NeuralNetworkEngine({
    points: generateNeuralNetworkDataset('circle', { noise: 0.1, seed: 777 }),
    hiddenLayers: [4, 2],
    activation: 'relu',
    learningRate: 10,
    regularization: 'l2',
    regularizationRate: 10,
    maxEpochs: 100,
    convergenceThreshold: 0,
  })
  engine.run()
  const state = engine.getState()
  assert(state.stopReason === 'error' && !!state.error, 'Divergence reports an explicit error')
  assert(Number.isFinite(state.loss) && state.probabilities.every(Number.isFinite), 'Last valid metrics remain finite')
}
console.log()

console.log('Test 8: Regression datasets and deterministic regeneration')
for (const type of ['plane', 'multi-gaussian'] as const) {
  const first = generateNeuralNetworkDataset(type, { numPoints: 51, seed: 17 })
  const second = generateNeuralNetworkDataset(type, { numPoints: 51, seed: 17 })
  assert(first.length === 51 && JSON.stringify(first) === JSON.stringify(second), `[${type}] is repeatable and has the requested size`)
  assert(first.every((point) => point.label !== undefined && point.label >= -1 && point.label <= 1), `[${type}] has bounded continuous targets`)
}
for (const type of ['circle', 'gaussian', 'spiral'] as const) {
  assert(generateNeuralNetworkDataset(type, { numPoints: 51 }).length === 51, `[${type}] supports odd dataset sizes`)
}
console.log()

console.log('Test 9: Mini-batch snapshots resume deterministically')
{
  const config: NeuralNetworkConfig = {
    points: generateNeuralNetworkDataset('xor', { numPoints: 31, seed: 33 }),
    hiddenLayers: [3],
    activation: 'tanh',
    learningRate: 0.03,
    regularization: 'none',
    regularizationRate: 0,
    batchSize: 7,
    seed: 55,
    maxEpochs: 8,
    convergenceThreshold: 0,
  }
  const uninterrupted = new NeuralNetworkEngine(config)
  uninterrupted.run()
  const interrupted = new NeuralNetworkEngine(config)
  for (let i = 0; i < 3; i++) interrupted.step()
  const resumed = NeuralNetworkEngine.fromSnapshot(interrupted.createSnapshot())
  resumed.run()
  assert(JSON.stringify(resumed.createSnapshot().weights) === JSON.stringify(uninterrupted.createSnapshot().weights), 'Resuming preserves the mini-batch shuffle and weights')
  assert(JSON.stringify(resumed.getState().probabilities) === JSON.stringify(uninterrupted.getState().probabilities), 'Resumed predictions match uninterrupted training')
}
console.log()

console.log('Test 10: Saturated classification loss remains meaningful')
for (const [label, logit] of [[0, 1000], [1, -1000]] as const) {
  const engine = new NeuralNetworkEngine({
    points: [{ x: 1, y: 0, label }],
    hiddenLayers: [],
    activation: 'tanh',
    learningRate: 1,
    regularization: 'none',
    regularizationRate: 0,
    maxEpochs: 3,
    convergenceThreshold: 1e-7,
    initialWeights: [[[logit, 0]]],
    initialBiases: [[0]],
  })
  assert(Math.abs(engine.getState().loss - 1000) < 1e-9, `[class ${label}] extreme misclassification has the correct loss`)
  engine.step()
  assert(engine.getState().loss < 1000 && engine.getState().stopReason === null, `[class ${label}] saturated training continues instead of falsely converging`)
}
console.log()

console.log('Test 11: Dataset and training configuration matrix')
{
  const datasetTypes = ['circle', 'xor', 'gaussian', 'spiral', 'plane', 'multi-gaussian'] as const
  const activations = ['relu', 'tanh', 'sigmoid', 'linear'] as const
  const regularizations = ['none', 'l1', 'l2'] as const
  const issues: string[] = []
  let scenarios = 0
  for (const dataset of datasetTypes) {
    const problem = dataset === 'plane' || dataset === 'multi-gaussian' ? 'regression' : 'classification'
    for (const noise of [0, 0.5]) for (const seed of [0, 4294967295]) {
      const points = generateNeuralNetworkDataset(dataset, { numPoints: 41, noise, seed })
      const repeated = generateNeuralNetworkDataset(dataset, { numPoints: 41, noise, seed })
      if (points.length !== 41 || JSON.stringify(points) !== JSON.stringify(repeated)) {
        issues.push(`${dataset}: dataset generation is not deterministic`)
      }
      for (const testRatio of [0.1, 0.9]) {
        const { train, test } = splitTrainTest(points, testRatio, seed)
        const trainSet = new Set(train)
        if (train.length + test.length !== points.length || test.some((point) => trainSet.has(point))) {
          issues.push(`${dataset}: train/test split overlaps or loses points`)
        }
        for (const activation of activations) for (const regularization of regularizations) for (const batchSize of [1, 10, 200]) {
          const engine = new NeuralNetworkEngine({
            points: train, testPoints: test, problem, hiddenLayers: [4, 2], activation,
            learningRate: 0.001, regularization, regularizationRate: 0.003,
            batchSize, seed, maxEpochs: 4, convergenceThreshold: 0,
          })
          for (let epoch = 0; epoch < 3; epoch++) engine.step()
          const state = engine.getState()
          const validOutputs = state.probabilities.every((value) =>
            Number.isFinite(value) && (problem === 'regression' || (value >= 0 && value <= 1))
          )
          if (state.epoch !== 3 || state.stopReason !== null || !Number.isFinite(state.loss) ||
              state.testLoss === null || !Number.isFinite(state.testLoss) || !validOutputs ||
              state.lossHistory.length !== 4 || state.predictions.length !== train.length) {
            issues.push(`${dataset}/${noise}/${seed}/${testRatio}/${activation}/${regularization}/${batchSize}`)
          }
          scenarios++
        }
      }
    }
  }
  if (issues.length) console.log(`  First issues: ${issues.slice(0, 5).join(', ')}`)
  assert(issues.length === 0, `All ${scenarios} dataset and training scenarios remain consistent`)
}
console.log()

console.log('Test 12: Feature and architecture boundaries')
{
  const values: Record<NeuralNetworkFeature, number> = {
    x: 2, y: -3, x2: 4, y2: 9, xy: -6, sinX: Math.sin(2), sinY: Math.sin(-3),
  }
  const issues: string[] = []
  for (let mask = 1; mask < 1 << NEURAL_NETWORK_FEATURES.length; mask++) {
    const features = NEURAL_NETWORK_FEATURES.filter((_, index) => mask & (1 << index)).map((feature) => feature.id)
    const engine = new NeuralNetworkEngine({
      points: [{ x: 2, y: -3, label: 1 }], features, hiddenLayers: [2], activation: 'tanh',
      learningRate: 0.001, regularization: 'none', regularizationRate: 0, maxEpochs: 2, convergenceThreshold: 0,
    })
    const inputs = engine.getActivationsAt(2, -3)[0]
    engine.step()
    if (inputs.length !== features.length || features.some((feature, index) => Math.abs(inputs[index] - values[feature]) > 1e-12) ||
        !Number.isFinite(engine.getState().loss)) issues.push(features.join(','))
  }
  assert(issues.length === 0, 'All 127 nonempty feature combinations use the correct inputs')
  for (const hiddenLayers of [[], [1], [8, 8, 8, 8, 8, 8]]) {
    const engine = new NeuralNetworkEngine({
      points: generateNeuralNetworkDataset('circle', { numPoints: 20 }), hiddenLayers,
      features: NEURAL_NETWORK_FEATURES.map((feature) => feature.id), activation: 'tanh',
      learningRate: 0.001, regularization: 'none', regularizationRate: 0, batchSize: 1,
      maxEpochs: 2, convergenceThreshold: 0,
    })
    engine.step()
    const sizes = engine.getState().layers.map((layer) => layer.neuronCount)
    assert(JSON.stringify(sizes) === JSON.stringify([7, ...hiddenLayers, 1]) && Number.isFinite(engine.getState().loss),
      `Architecture [${hiddenLayers.join(', ')}] trains with all features`)
  }
}
console.log()

console.log('Test 13: Gradients across problem types and regularization')
{
  const initialWeights = [
    [[0.5, -0.4], [-0.2, 0.3]],
    [[0.6, -0.7]],
  ]
  const initialBiases = [[0.1, 0.4], [0.2]]
  const epsilon = 1e-5
  let maxError = 0
  let checks = 0
  for (const problem of ['classification', 'regression'] as const) {
    const points: DataPoint[] = problem === 'classification'
      ? [{ x: 0.3, y: -0.4, label: 0 }, { x: -0.5, y: 0.7, label: 1 }]
      : [{ x: 0.3, y: -0.4, label: 0.5 }, { x: -0.5, y: 0.7, label: -0.3 }]
    for (const activation of ['relu', 'tanh', 'sigmoid', 'linear'] as const) {
      for (const regularization of ['none', 'l1', 'l2'] as const) {
        const config: NeuralNetworkConfig = {
          points, problem, hiddenLayers: [2], activation, learningRate: 0.01,
          regularization, regularizationRate: 0.07, maxEpochs: 2, convergenceThreshold: 0,
          initialWeights, initialBiases,
        }
        const gradients = new NeuralNetworkEngine(config)._debugGetGradients()
        const objective = (weights: number[][][], biases: number[][]) => {
          const loss = new NeuralNetworkEngine({ ...config, initialWeights: weights, initialBiases: biases }).getState().loss
          const penalty = weights.flat(2).reduce((sum, weight) =>
            sum + penaltyFor(regularization, weight), 0)
          return loss + config.regularizationRate * penalty
        }
        for (let layer = 0; layer < initialWeights.length; layer++) {
          for (let neuron = 0; neuron < initialWeights[layer].length; neuron++) {
            for (let input = 0; input < initialWeights[layer][neuron].length; input++) {
              const plus = initialWeights.map((item) => item.map((row) => [...row]))
              const minus = initialWeights.map((item) => item.map((row) => [...row]))
              plus[layer][neuron][input] += epsilon
              minus[layer][neuron][input] -= epsilon
              const numeric = (objective(plus, initialBiases) - objective(minus, initialBiases)) / (2 * epsilon)
              maxError = Math.max(maxError, Math.abs(numeric - gradients.dW[layer][neuron][input]))
              checks++
            }
            const plus = initialBiases.map((item) => [...item])
            const minus = initialBiases.map((item) => [...item])
            plus[layer][neuron] += epsilon
            minus[layer][neuron] -= epsilon
            const numeric = (objective(initialWeights, plus) - objective(initialWeights, minus)) / (2 * epsilon)
            maxError = Math.max(maxError, Math.abs(numeric - gradients.dB[layer][neuron]))
            checks++
          }
        }
      }
    }
  }
  assert(maxError < 1e-5, `${checks} gradients match finite differences (max error ${maxError.toExponential(2)})`)
}
console.log()

console.log('Test 14: Held-out data never changes training')
{
  const train = generateNeuralNetworkDataset('circle', { numPoints: 20, seed: 33 })
  const test = generateNeuralNetworkDataset('circle', { numPoints: 10, seed: 44 })
  const config: NeuralNetworkConfig = {
    points: train, testPoints: test, hiddenLayers: [4, 2], activation: 'tanh',
    learningRate: 0.03, regularization: 'none', regularizationRate: 0, batchSize: 7,
    seed: 55, maxEpochs: 10, convergenceThreshold: 0,
  }
  const first = new NeuralNetworkEngine(config)
  const second = new NeuralNetworkEngine({
    ...config,
    testPoints: test.map((point) => ({ ...point, label: point.label === 1 ? 0 : 1 })),
  })
  first.run()
  second.run()
  assert(JSON.stringify(first.createSnapshot().weights) === JSON.stringify(second.createSnapshot().weights),
    'Changing holdout labels does not change trained weights')
  assert(first.getState().testLoss !== second.getState().testLoss, 'Holdout metrics reflect their own labels')
}
console.log()

console.log('Test 15: Held-out learning across all playground datasets')
{
  for (const dataset of ['circle', 'xor', 'gaussian', 'spiral', 'plane', 'multi-gaussian'] as const) {
    const problem = dataset === 'plane' || dataset === 'multi-gaussian' ? 'regression' : 'classification'
    const points = generateNeuralNetworkDataset(dataset, { noise: 0.1, seed: 12345 })
    const { train, test } = splitTrainTest(points, 0.5, 12346)
    const engine = new NeuralNetworkEngine({
      points: train, testPoints: test, problem, features: ['x', 'y'], hiddenLayers: [4, 2],
      activation: 'tanh', learningRate: 0.03, regularization: 'none', regularizationRate: 0,
      batchSize: 10, seed: 12345, maxEpochs: 3000, convergenceThreshold: 1e-7,
    })
    const initialLoss = engine.getState().loss
    engine.run()
    const state = engine.getState()
    assert(state.loss < initialLoss && state.testLoss !== null && Number.isFinite(state.testLoss),
      `[${dataset}] learns with a finite holdout loss`)
    if (problem === 'regression') {
      assert(state.testLoss !== null && state.testLoss < 0.05, `[${dataset}] holdout half-squared error < 0.05`)
    } else if (dataset !== 'spiral') {
      assert(state.testAccuracy !== null && state.testAccuracy >= 0.9, `[${dataset}] holdout accuracy >= 90%`)
    } else {
      console.log(`  [spiral] default holdout accuracy: ${((state.testAccuracy ?? 0) * 100).toFixed(1)}%`)
    }
  }
  const spiral = generateNeuralNetworkDataset('spiral', { noise: 0.1, seed: 12345 })
  const { train, test } = splitTrainTest(spiral, 0.1, 12346)
  const tuned = new NeuralNetworkEngine({
    points: train, testPoints: test, problem: 'classification',
    features: NEURAL_NETWORK_FEATURES.map((feature) => feature.id),
    hiddenLayers: [8, 8, 8, 8], activation: 'tanh', learningRate: 0.03,
    regularization: 'none', regularizationRate: 0, batchSize: 10,
    seed: 12345, maxEpochs: 3000, convergenceThreshold: 1e-7,
  })
  tuned.run()
  assert(tuned.getState().testAccuracy !== null && (tuned.getState().testAccuracy ?? 0) >= 0.8,
    '[spiral] tuned network reaches >= 80% accuracy on the 20-point holdout')
}
console.log()

async function testWorker(): Promise<void> {
  console.log('Test 16: Worker returns the trained model with its metrics')
  const engine = new NeuralNetworkEngine({
    points: generateNeuralNetworkDataset('circle', { numPoints: 40, seed: 77 }),
    hiddenLayers: [4, 2],
    activation: 'tanh',
    learningRate: 0.1,
    regularization: 'none',
    regularizationRate: 0,
    batchSize: 10,
    maxEpochs: 20,
    convergenceThreshold: 0,
  })
  const messages: NeuralNetworkWorkerResponse[] = []
  const scope: {
    onmessage: ((event: MessageEvent<NeuralNetworkWorkerRequest>) => void) | null
    postMessage: (message: NeuralNetworkWorkerResponse) => void
  } = { onmessage: null, postMessage: (message) => messages.push(message) }
  const previousSelf = Object.getOwnPropertyDescriptor(globalThis, 'self')
  Object.defineProperty(globalThis, 'self', { value: scope, configurable: true })
  try {
    await import('../workers/neuralNetworkRunWorker')
    const handler = () => scope.onmessage
    const onMessage = handler()
    if (!onMessage) throw new Error('Worker did not register a message handler.')
    onMessage(new MessageEvent('message', { data: { type: 'start', mode: 'run', snapshot: engine.createSnapshot() } }))
    const result = messages[0]
    assert(result?.type === 'done', 'Worker completes and returns a snapshot')
    if (result?.type === 'done') {
      const restored = NeuralNetworkEngine.fromSnapshot(result.snapshot)
      const point = result.snapshot.config.points[0]
      assert(result.snapshot.state.epoch === 20, 'Worker snapshot contains the completed epoch')
      assert(Math.abs(restored.getOutputAt(point.x, point.y) - result.snapshot.state.probabilities[0]) < 1e-12, 'Worker weights match its reported predictions')
    }
  } finally {
    if (previousSelf) Object.defineProperty(globalThis, 'self', previousSelf)
    else Reflect.deleteProperty(globalThis, 'self')
  }
  console.log()
}

testWorker().then(
  () => {
    console.log(failures === 0 ? '=== All tests passed ===' : `=== ${failures} test(s) FAILED ===`)
    process.exit(failures === 0 ? 0 : 1)
  },
  (error: unknown) => {
    console.error('Worker test failed:', error)
    process.exit(1)
  }
)
