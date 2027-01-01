import assert from 'node:assert/strict'
import test from 'node:test'
import { createTextCorpus, encodeSentence, encodeText, tokenizeText } from '../data/lstmTextDataset'
import {
  TextSequenceEngine,
  type SequenceModel,
  type SequenceParameters,
  type TextSequenceConfig,
} from '../engines/TextSequenceEngine'

const corpus = createTextCorpus(12345)
const encode = (sentence: string) => encodeSentence(sentence, corpus.vocabulary)

function config(model: SequenceModel): TextSequenceConfig {
  return {
    model,
    vocabulary: corpus.vocabulary,
    train: corpus.train.slice(0, 12).map(encode),
    test: corpus.test.slice(0, 4).map(encode),
    hiddenSize: 3,
    learningRate: 0.1,
    seed: 12345,
    batchSize: 4,
    maxEpochs: 20,
  }
}

test('corpus is reproducible and splits whole unique sentences without vocabulary leakage', () => {
  assert.deepEqual(corpus, createTextCorpus(12345))
  assert.equal(new Set([...corpus.train, ...corpus.test]).size, corpus.train.length + corpus.test.length)
  assert.ok(corpus.train.every((sentence) => !corpus.test.includes(sentence)))
  const trainingWords = new Set(corpus.train.flatMap(tokenizeText))
  assert.ok(corpus.vocabulary.slice(3).every((word) => trainingWords.has(word)))
  assert.deepEqual(tokenizeText('The CAT, unknown!'), ['the', 'cat', 'unknown'])
  assert.deepEqual(encodeText('outside', corpus.vocabulary), [corpus.vocabulary.indexOf('<unk>')])
})

test('LSTM gate values, memory, hidden state and prediction probabilities agree', () => {
  const engine = new TextSequenceEngine(config('lstm'))
  const frame = engine.forward(encode(corpus.test[0]).slice(0, -1))[2]
  for (let i = 0; i < 3; i++) {
    for (const gate of [frame.forget[i], frame.input[i], frame.outputGate[i]]) {
      assert.ok(gate >= 0 && gate <= 1)
    }
    const cell = frame.forget[i] * frame.previousCell[i] + frame.input[i] * frame.candidate[i]
    assert.ok(Math.abs(frame.cell[i] - cell) < 1e-12)
    assert.ok(Math.abs(frame.hidden[i] - frame.outputGate[i] * Math.tanh(cell)) < 1e-12)
  }
  assert.equal(frame.probabilities[0], 0)
  assert.ok(Math.abs(frame.probabilities.reduce((sum, value) => sum + value, 0) - 1) < 1e-12)
})

test('a prediction never uses later words in the prompt', () => {
  const engine = new TextSequenceEngine(config('lstm'))
  const prefix = [0, ...encodeText('the cat sat', corpus.vocabulary)]
  const longer = [...prefix, ...encodeText('on the mat', corpus.vocabulary)]
  const earlier = engine.forward(prefix).at(-1)
  const withFuture = engine.forward(longer)[prefix.length - 1]
  assert.deepEqual(earlier, withFuture)
})

for (const model of ['lstm', 'rnn'] as const) {
  test(`${model} backpropagation matches finite differences`, () => {
    const engine = new TextSequenceEngine(config(model))
    const sequence = encode(corpus.train[0])
    const snapshot = engine.createSnapshot()
    const analytical = engine._debugGradients(sequence)
    const h = snapshot.config.hiddenSize
    const positions: Array<[keyof SequenceParameters, number, number | null]> = [
      ['embedding', sequence[2], 1],
      ['recurrent', 0, 1],
      ['recurrent', 0, h + 1],
      ['recurrentBias', 0, null],
      ['output', sequence[3], 1],
      ['outputBias', sequence[3], null],
    ]
    if (model === 'lstm') {
      for (const gate of [1, 2, 3]) {
        positions.push(['recurrent', gate * h, h + 1], ['recurrentBias', gate * h, null])
      }
    }
    for (const [group, row, column] of positions) {
      const read = (parameters: SequenceParameters) => {
        const values = parameters[group]
        return column === null ? (values as number[])[row] : (values as number[][])[row][column]
      }
      const perturb = (parameters: SequenceParameters, amount: number) => {
        const values = parameters[group]
        if (column === null) (values as number[])[row] += amount
        else (values as number[][])[row][column] += amount
      }
      const epsilon = 1e-5
      const plus = structuredClone(snapshot)
      const minus = structuredClone(snapshot)
      perturb(plus.parameters, epsilon)
      perturb(minus.parameters, -epsilon)
      const numeric = (TextSequenceEngine.fromSnapshot(plus).sequenceLoss(sequence) -
        TextSequenceEngine.fromSnapshot(minus).sequenceLoss(sequence)) / (2 * epsilon)
      assert.ok(Math.abs(numeric - read(analytical)) < 1e-6, `${group}[${row}][${column}]: ${numeric} vs ${read(analytical)}`)
    }
  })

  test(`${model} snapshots resume deterministically without training on test sentences`, () => {
    const first = new TextSequenceEngine(config(model))
    const changedTest = new TextSequenceEngine({ ...config(model), test: corpus.test.slice(4, 8).map(encode) })
    first.step()
    changedTest.step()
    assert.deepEqual(first.createSnapshot().parameters, changedTest.createSnapshot().parameters)
    const resumed = TextSequenceEngine.fromSnapshot(first.createSnapshot())
    first.step()
    resumed.step()
    assert.deepEqual(first.createSnapshot(), resumed.createSnapshot())
  })
}

test('default LSTM learns on held-out sentences', () => {
  const engine = new TextSequenceEngine({
    ...config('lstm'),
    train: corpus.train.map(encode),
    test: corpus.test.map(encode),
    hiddenSize: 8,
    learningRate: 0.25,
    batchSize: 8,
  })
  const initial = engine.getState().testLoss
  for (let epoch = 0; epoch < 20; epoch++) engine.step()
  assert.ok(engine.getState().testLoss < initial * 0.75)
})

test('LSTM and RNN comparisons use the same batch shuffle', () => {
  const lstm = new TextSequenceEngine(config('lstm'))
  const rnn = new TextSequenceEngine(config('rnn'))
  assert.equal(lstm.createSnapshot().rngState, rnn.createSnapshot().rngState)
  lstm.step()
  rnn.step()
  assert.equal(lstm.createSnapshot().rngState, rnn.createSnapshot().rngState)
})

test('non-finite scores fail explicitly without changing the last model state', () => {
  const engine = new TextSequenceEngine(config('lstm'))
  const hidden = engine.forward([0])[0].hidden
  const index = hidden.findIndex((value) => value !== 0)
  assert.ok(index >= 0)
  const snapshot = engine.createSnapshot()
  snapshot.parameters.outputBias[1] = Number.MAX_VALUE
  snapshot.parameters.output[1][index] = Math.sign(hidden[index]) * Number.MAX_VALUE
  const unstable = TextSequenceEngine.fromSnapshot(snapshot)
  const before = unstable.createSnapshot()
  assert.throws(() => unstable.step(), /non-finite/)
  assert.deepEqual(unstable.createSnapshot(), before)
})
