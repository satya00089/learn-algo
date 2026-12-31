import assert from 'node:assert/strict'
import test from 'node:test'
import { createAutoencoderDataset } from '../data/autoencoderDataset'
import { AutoencoderEngine, type AutoencoderConfig } from '../engines/AutoencoderEngine'

const dataset = createAutoencoderDataset(12345, 0.1)
const config: AutoencoderConfig = {
  train: dataset.train,
  test: dataset.test,
  latentSize: 4,
  learningRate: 1,
  seed: 12345,
  batchSize: 8,
  maxEpochs: 500,
}

test('patterns and noise are reproducible, with disjoint held-out clean images', () => {
  assert.deepEqual(dataset, createAutoencoderDataset(12345, 0.1))
  const all = [...dataset.train, ...dataset.test]
  assert.equal(new Set(all.map((sample) => sample.clean.join(''))).size, all.length)
  assert.ok(dataset.test.every((sample) => !dataset.train.some((item) => item.id === sample.id)))
  assert.ok(dataset.test.every((sample) => dataset.train.some((item) => item.family === sample.family)))
  assert.ok(all.some((sample) => sample.input.some((value, index) => value !== sample.clean[index])))
  const clean = createAutoencoderDataset(12345, 0)
  assert.ok([...clean.train, ...clean.test].every((sample) => sample.input.every((value, index) => value === sample.clean[index])))
  assert.deepEqual(clean.train.map((sample) => sample.id), dataset.train.map((sample) => sample.id))
})

test('encoded values, decoded pixels and reconstruction loss are real model outputs', () => {
  const engine = new AutoencoderEngine(config)
  const sample = dataset.test[0]
  const latent = engine.encode(sample.input)
  const reconstruction = engine.reconstruct(sample.input)
  assert.equal(latent.length, config.latentSize)
  assert.ok(latent.every((value) => value >= -1 && value <= 1))
  assert.deepEqual(engine.decode(latent), reconstruction)
  assert.ok(reconstruction.every((value) => value >= 0 && value <= 1))
  const loss = reconstruction.reduce((sum, value, index) => sum + (value - sample.clean[index]) ** 2, 0) / 64
  assert.ok(Math.abs(engine.sampleLoss(sample) - loss) < 1e-12)
  assert.throws(() => engine.decode([0]), /Bottleneck/)
})

test('backpropagation agrees with finite differences in every layer', () => {
  const engine = new AutoencoderEngine(config)
  const sample = dataset.train[0]
  const snapshot = engine.createSnapshot()
  const analytical = engine._debugGradients(sample)
  const activePixel = sample.input.findIndex((value) => value === 1)
  assert.ok(activePixel >= 0)
  const positions = [[0, 0, activePixel], [1, 0, 0], [2, 0, 0], [3, 0, 0]]
  for (const [layer, neuron, input] of positions) {
    for (const bias of [false, true]) {
      const plus = structuredClone(snapshot)
      const minus = structuredClone(snapshot)
      const epsilon = 1e-5
      if (bias) {
        plus.parameters.biases[layer][neuron] += epsilon
        minus.parameters.biases[layer][neuron] -= epsilon
      } else {
        plus.parameters.weights[layer][neuron][input] += epsilon
        minus.parameters.weights[layer][neuron][input] -= epsilon
      }
      const numeric = (AutoencoderEngine.fromSnapshot(plus).sampleLoss(sample) -
        AutoencoderEngine.fromSnapshot(minus).sampleLoss(sample)) / (2 * epsilon)
      const actual = bias ? analytical.biases[layer][neuron] : analytical.weights[layer][neuron][input]
      assert.ok(Math.abs(numeric - actual) < 1e-6, `layer ${layer} ${bias ? 'bias' : 'weight'}: ${numeric} vs ${actual}`)
    }
  }
})

test('training ignores test images and resumes reproducibly', () => {
  const first = new AutoencoderEngine(config)
  const changedTest = new AutoencoderEngine({ ...config, test: dataset.test.map((sample) => ({
    ...sample, clean: sample.clean.map((value) => 1 - value),
  })) })
  first.step()
  changedTest.step()
  assert.deepEqual(first.createSnapshot().parameters, changedTest.createSnapshot().parameters)
  const resumed = AutoencoderEngine.fromSnapshot(first.createSnapshot())
  first.step()
  resumed.step()
  assert.deepEqual(first.createSnapshot(), resumed.createSnapshot())
})

test('default model learns to reconstruct held-out variants', () => {
  const engine = new AutoencoderEngine(config)
  const initial = engine.getState().testLoss
  const initialSample = engine.sampleLoss(dataset.test[0])
  for (let epoch = 0; epoch < 100; epoch++) engine.step()
  assert.ok(engine.getState().testLoss < initial * 0.5)
  assert.ok(engine.sampleLoss(dataset.test[0]) < initialSample * 0.6)
})

test('boundary settings produce finite reconstructions', () => {
  for (const seed of [0, 4294967295]) {
    for (const noise of [0, 0.3]) {
      for (const latentSize of [2, 6]) {
        for (const learningRate of [0.1, 1]) {
          const samples = createAutoencoderDataset(seed, noise)
          const engine = new AutoencoderEngine({ ...config, ...samples, latentSize, learningRate, seed })
          engine.step()
          engine.step()
          assert.ok(Number.isFinite(engine.getState().trainLoss) && Number.isFinite(engine.getState().testLoss))
          assert.ok(engine.reconstruct(samples.test[0].input).every((value) => Number.isFinite(value) && value >= 0 && value <= 1))
        }
      }
    }
  }
})

test('numerical errors leave the last model state intact', () => {
  const engine = new AutoencoderEngine(config)
  const snapshot = engine.createSnapshot()
  snapshot.parameters.biases[0][0] = Number.MAX_VALUE
  snapshot.parameters.weights[0][0].fill(Number.MAX_VALUE)
  const unstable = AutoencoderEngine.fromSnapshot(snapshot)
  const before = unstable.createSnapshot()
  assert.throws(() => unstable.step(), /non-finite/)
  assert.deepEqual(unstable.createSnapshot(), before)
})
