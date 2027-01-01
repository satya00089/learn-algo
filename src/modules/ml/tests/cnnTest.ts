import assert from 'node:assert/strict'
import test from 'node:test'
import { createAutoencoderDataset } from '../data/autoencoderDataset'
import { createCNNDataset } from '../data/cnnDataset'
import { CNN_CLASSES, CNNEngine, cnnGeometry, type CNNConfig } from '../engines/CNNEngine'

const dataset = createAutoencoderDataset(12345, 0.1)
const config: CNNConfig = {
  ...dataset,
  filters: 4,
  learningRate: 0.1,
  seed: 12345,
  batchSize: 8,
  maxEpochs: 200,
}

test('convolution, ReLU, pooling and softmax match hand calculations', () => {
  const engine = new CNNEngine({ ...config, filters: 1 })
  const snapshot = engine.createSnapshot()
  snapshot.parameters.kernels[0] = [1, 0, 0, 0, 2, 0, 0, 0, -1]
  snapshot.parameters.convolutionBiases[0] = 0.25
  const probe = CNNEngine.fromSnapshot(snapshot)
  const input = Array.from({ length: 64 }, (_, index) => (index % 8 + Math.floor(index / 8)) / 14)
  const result = probe.forward(input)
  const expected = input[1 * 8 + 2] + 2 * input[2 * 8 + 3] - input[3 * 8 + 4] + 0.25
  assert.ok(Math.abs(result.convolution[0][1 * 6 + 2] - expected) < 1e-12)
  assert.equal(result.activation[0][1 * 6 + 2], Math.max(0, expected))
  assert.equal(result.pooled[0][0], Math.max(...[0, 1, 6, 7].map((index) => result.activation[0][index])))
  assert.ok(Math.abs(result.probabilities.reduce((sum, value) => sum + value, 0) - 1) < 1e-12)
  snapshot.parameters.kernels[0].fill(0)
  snapshot.parameters.convolutionBiases[0] = -1
  const negative = CNNEngine.fromSnapshot(snapshot).forward(input)
  assert.ok(negative.activation[0].every((value) => value === 0))
  assert.ok(negative.pooled[0].every((value) => value === 0))
})

test('CNN gradients match finite differences for filters and classifier', () => {
  const engine = new CNNEngine(config)
  const sample = dataset.train[0]
  const snapshot = engine.createSnapshot()
  const analytical = engine._debugGradients(sample)
  const positions: Array<{ group: 'kernels' | 'outputWeights'; row: number; column: number }> = [
    { group: 'kernels', row: 0, column: 3 },
    { group: 'kernels', row: 1, column: 4 },
    { group: 'outputWeights', row: 0, column: 0 },
    { group: 'outputWeights', row: 2, column: 10 },
  ]
  for (const { group, row, column } of positions) {
    assert.ok(Math.abs(analytical[group][row][column]) > 1e-8, `${group}[${row}][${column}] must exercise a nonzero gradient`)
    const epsilon = 1e-5
    const plus = structuredClone(snapshot)
    const minus = structuredClone(snapshot)
    plus.parameters[group][row][column] += epsilon
    minus.parameters[group][row][column] -= epsilon
    const numeric = (CNNEngine.fromSnapshot(plus).sampleLoss(sample) -
      CNNEngine.fromSnapshot(minus).sampleLoss(sample)) / (2 * epsilon)
    assert.ok(Math.abs(numeric - analytical[group][row][column]) < 1e-6, `${group}[${row}][${column}]`)
  }
  for (const group of ['convolutionBiases', 'outputBiases'] as const) {
    const epsilon = 1e-5
    const plus = structuredClone(snapshot)
    const minus = structuredClone(snapshot)
    plus.parameters[group][0] += epsilon
    minus.parameters[group][0] -= epsilon
    const numeric = (CNNEngine.fromSnapshot(plus).sampleLoss(sample) -
      CNNEngine.fromSnapshot(minus).sampleLoss(sample)) / (2 * epsilon)
    assert.ok(Math.abs(numeric - analytical[group][0]) < 1e-6, `${group}[0]`)
  }
})

test('default CNN learns held-out shape variants and reports their real accuracy', () => {
  const engine = new CNNEngine(config)
  const initialLoss = engine.getState().testLoss
  for (let epoch = 0; epoch < 20; epoch++) engine.step()
  const state = engine.getState()
  const correct = dataset.test.filter((sample) => {
    const probabilities = engine.forward(sample.input).probabilities
    return CNN_CLASSES[probabilities.indexOf(Math.max(...probabilities))] === sample.family
  }).length
  assert.equal(state.testAccuracy, correct / dataset.test.length)
  assert.ok(state.testAccuracy >= 0.9)
  assert.ok(state.testLoss < initialLoss * 0.5)
})

test('training ignores test labels and snapshots resume reproducibly', () => {
  const first = new CNNEngine(config)
  const changedTest = new CNNEngine({ ...config, test: dataset.test.map((sample) => ({
    ...sample, family: CNN_CLASSES[((CNN_CLASSES as readonly string[]).indexOf(sample.family) + 1) % CNN_CLASSES.length],
  })) })
  first.step()
  changedTest.step()
  assert.deepEqual(first.createSnapshot().parameters, changedTest.createSnapshot().parameters)
  const resumed = CNNEngine.fromSnapshot(first.createSnapshot())
  first.step()
  resumed.step()
  assert.deepEqual(first.createSnapshot(), resumed.createSnapshot())
})

test('boundary settings produce finite class probabilities', () => {
  for (const seed of [0, 4294967295]) {
    for (const noise of [0, 0.3]) {
      for (const filters of [1, 6]) {
        const samples = createAutoencoderDataset(seed, noise)
        const engine = new CNNEngine({ ...config, ...samples, filters, seed })
        engine.step()
        const result = engine.forward(samples.test[0].input)
        assert.ok(result.probabilities.every((value) => Number.isFinite(value) && value >= 0 && value <= 1))
        assert.ok(Math.abs(result.probabilities.reduce((sum, value) => sum + value, 0) - 1) < 1e-12)
      }
    }
  }
})

test('numerical errors leave the last CNN state intact', () => {
  const engine = new CNNEngine(config)
  const snapshot = engine.createSnapshot()
  snapshot.parameters.convolutionBiases[0] = Number.MAX_VALUE
  snapshot.parameters.kernels[0].fill(Number.MAX_VALUE)
  const unstable = CNNEngine.fromSnapshot(snapshot)
  const before = unstable.createSnapshot()
  assert.throws(() => unstable.step(), /non-finite/)
  assert.deepEqual(unstable.createSnapshot(), before)
})

test('handwritten digit dataset has real grayscale scans, ten classes and an isolated held-out split', () => {
  const digits = createCNNDataset('digits', 12345, 0)
  assert.equal(digits.classes.length, 10)
  assert.equal(digits.train.length + digits.test.length, 1797, 'every scan in the source set is used')
  assert.ok(digits.test.length > 400 && digits.test.length < 460, 'about a quarter of the scans are held out')
  const trainIds = new Set(digits.train.map((sample) => sample.id))
  assert.ok(digits.test.every((sample) => !trainIds.has(sample.id)), 'held-out scans are never training scans')
  for (const name of digits.classes) {
    const total = digits.train.filter((sample) => sample.family === name).length + digits.test.filter((sample) => sample.family === name).length
    assert.ok(total >= 174 && total <= 183, `${name} has its full set of scans`)
    assert.ok(digits.test.some((sample) => sample.family === name), `${name} has held-out scans`)
  }
  const pixels = digits.train.flatMap((sample) => sample.input)
  assert.ok(pixels.every((value) => value >= 0 && value <= 1))
  assert.ok(pixels.some((value) => value > 0 && value < 1), 'digits are grayscale, not binary')
  assert.deepEqual(createCNNDataset('digits', 12345, 0.1), createCNNDataset('digits', 12345, 0.1))
  assert.notDeepEqual(createCNNDataset('digits', 12345, 0.1).train[0].input, createCNNDataset('digits', 12346, 0.1).train[0].input)
  assert.equal(createCNNDataset('shapes', 12345, 0.1).classes.length, 6)
  assert.throws(() => createCNNDataset('digits', 1.5, 0), /Seed/)
  assert.throws(() => createCNNDataset('digits', 1, 0.9), /Noise/)
})

test('the CNN supports a ten-class dataset: parameters, gradients and learning', () => {
  const digits = createCNNDataset('digits', 12345, 0)
  const digitConfig: CNNConfig = { ...config, train: digits.train, test: digits.test, classes: digits.classes }
  const engine = new CNNEngine(digitConfig)
  assert.equal(engine.parameterCount(), 4 * 9 + 4 + 10 * 4 * 9 + 10)
  const sample = digits.train[0]
  const analytic = engine._debugGradients(sample)
  const snapshot = engine.createSnapshot()
  const epsilon = 1e-5
  for (const [row, column] of [[0, 3], [2, 5]]) {
    const plus = CNNEngine.fromSnapshot({ ...snapshot, parameters: structuredClone(snapshot.parameters) })
    const minus = CNNEngine.fromSnapshot({ ...snapshot, parameters: structuredClone(snapshot.parameters) })
    const plusSnapshot = plus.createSnapshot()
    const minusSnapshot = minus.createSnapshot()
    plusSnapshot.parameters.outputWeights[row][column] += epsilon
    minusSnapshot.parameters.outputWeights[row][column] -= epsilon
    const numeric = (CNNEngine.fromSnapshot(plusSnapshot).sampleLoss(sample) - CNNEngine.fromSnapshot(minusSnapshot).sampleLoss(sample)) / (2 * epsilon)
    assert.ok(Math.abs(numeric - analytic.outputWeights[row][column]) < 1e-5, `output gradient ${row},${column}`)
  }
  const initialLoss = engine.getState().trainLoss
  for (let epoch = 0; epoch < 60; epoch++) engine.step()
  assert.ok(engine.getState().trainLoss < initialLoss / 3)
  assert.ok(engine.getState().testAccuracy >= 0.75, `digits held-out accuracy ${engine.getState().testAccuracy}`)
})

test('class lists are validated', () => {
  assert.throws(() => new CNNEngine({ ...config, classes: ['Vertical bar'] }), /two distinct classes/)
  assert.throws(() => new CNNEngine({ ...config, classes: ['Vertical bar', 'Vertical bar', 'Box'] }), /distinct/)
  assert.throws(() => new CNNEngine({ ...config, classes: ['Vertical bar', 'Box'] }), /Unknown image class/)
})

test('zero padding gives 8x8 maps and gradients that match finite differences', () => {
  assert.deepEqual(cnnGeometry(0), { padding: 0, featureSide: 6, poolSide: 3, windows: 36 })
  assert.deepEqual(cnnGeometry(1), { padding: 1, featureSide: 8, poolSide: 4, windows: 64 })
  const padded = new CNNEngine({ ...config, padding: 1, filters: 2 })
  const result = padded.forward(config.train[0].input)
  assert.equal(result.convolution[0].length, 64)
  assert.equal(result.pooled[0].length, 16)
  assert.equal(padded.parameterCount(), 2 * 9 + 2 + 6 * 32 + 6)

  const sample = config.train[3]
  const analytic = padded._debugGradients(sample)
  const snapshot = padded.createSnapshot()
  const epsilon = 1e-5
  // Check kernel weights touching the border, where padding matters most.
  for (const [filter, weight] of [[0, 0], [0, 8], [1, 4]]) {
    const bump = (delta: number) => {
      const copy = structuredClone(snapshot)
      copy.parameters.kernels[filter][weight] += delta
      return CNNEngine.fromSnapshot(copy).sampleLoss(sample)
    }
    const numeric = (bump(epsilon) - bump(-epsilon)) / (2 * epsilon)
    assert.ok(Math.abs(numeric - analytic.kernels[filter][weight]) < 1e-5, `padded kernel gradient ${filter},${weight}: ${numeric} vs ${analytic.kernels[filter][weight]}`)
  }
})

test('padded snapshots keep their padding and the default stays unpadded', () => {
  const engine = new CNNEngine({ ...config, padding: 1 })
  const restored = CNNEngine.fromSnapshot(engine.createSnapshot())
  assert.equal(restored.createSnapshot().config.padding, 1)
  assert.equal(new CNNEngine(config).createSnapshot().config.padding, 0)
  assert.throws(() => new CNNEngine({ ...config, padding: 2 as 0 }), /Padding must be 0 or 1/)
})
