import assert from 'node:assert/strict'
import test from 'node:test'
import { gaussianRandom } from '../algorithms/gaussianRandom'
import { AnomalyDetectionEngine } from '../engines/AnomalyDetectionEngine'
import { GMMEngine } from '../engines/GMMEngine'

test('statistical anomaly methods retain their parameters and finite scores', () => {
  const points = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }, { x: 10, y: 10 }]
  for (const method of ['z-score', 'iqr'] as const) {
    const engine = new AnomalyDetectionEngine({ points, method, contamination: 0.25 })
    for (let i = 0; i < 10 && !engine.getState().isComplete; i++) engine.step()
    const state = engine.getState()
    assert.ok(state.isComplete)
    assert.ok(state.points.every((point) => Number.isFinite(point.anomalyScore)))
    assert.ok(state.statisticalParams)
    if (method === 'iqr') {
      assert.ok('q1' in state.statisticalParams)
      assert.equal(state.statisticalParams.q1.x, 0.75)
      assert.equal(state.statisticalParams.q3.x, 4)
      assert.equal(state.statisticalParams.iqr.x, 3.25)
    } else {
      assert.ok('mean' in state.statisticalParams)
      assert.equal(state.statisticalParams.mean.x, 3.25)
    }
  }
})

test('GMM snapshots expose the same information criteria as the engine', () => {
  const engine = new GMMEngine({
    points: [{ x: -1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }],
    k: 1,
    maxIterations: 10,
    convergenceThreshold: 0.001,
    initialComponents: [{
      id: 0,
      mean: { x: 0, y: 0 },
      covariance: [[1, 0], [0, 1]],
      weight: 1,
      color: '#000000',
    }],
  })
  const checkSnapshot = () => {
    const state = engine.getState()
    assert.equal(state.bic, engine.getBIC())
    assert.equal(state.aic, engine.getAIC())
  }
  checkSnapshot()
  engine.step()
  checkSnapshot()
  engine.runToCompletion()
  checkSnapshot()
  engine.reset()
  checkSnapshot()
})

test('Gaussian sampling retries zero inputs and returns a finite result', () => {
  const original = Math.random
  const values = [0, 0.5, 0, 0.25]
  let index = 0
  try {
    Math.random = () => values[index++]
    assert.ok(Math.abs(gaussianRandom()) < 1e-12)
    assert.equal(index, 4)
  } finally {
    Math.random = original
  }
})
