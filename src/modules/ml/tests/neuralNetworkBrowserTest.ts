/**
 * Run against a running server with npm run test:neural-network-browser.
 * NN_LAYOUT_TEST_URL can override the default http://127.0.0.1:3000.
 */
import assert from 'node:assert/strict'
import puppeteer, { type Page } from 'puppeteer'
import { generateNeuralNetworkDataset, splitTrainTest } from '../algorithms/neuralNetworkDatasets'
import { NeuralNetworkEngine, type NeuralNetworkProblem } from '../engines/NeuralNetworkEngine'
import type { DataPoint } from '../types'
import { divergingColor } from '../visualizers/neuralNetworkVisualizer'

const origin = new URL(process.env.NN_LAYOUT_TEST_URL ?? 'http://127.0.0.1:3000').origin
const route = '/ml/neural-network-playground'
const controls = '[data-tour="playground-controls"]'
const output = '#nn-output-panel'

async function open(page: Page, query = '') {
  await page.goto(`${origin}${route}${query}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('button[aria-label="Play"]', { visible: true })
}

async function waitForEpoch(page: Page, epoch: number) {
  await page.waitForFunction(
    (selector, value) => Number(document.querySelector(`${selector} strong`)?.textContent) === value,
    {},
    controls,
    epoch
  )
}

async function setRange(page: Page, selector: string, value: number) {
  await page.$eval(selector, (element, next) => {
    if (!(element instanceof HTMLInputElement)) throw new Error('Missing range input')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    if (!setter) throw new Error('Cannot set range input')
    setter.call(element, String(next))
    element.dispatchEvent(new Event('input', { bubbles: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
  }, value)
  await page.waitForFunction(
    (target, next) => document.querySelector<HTMLInputElement>(target)?.value === String(next),
    {},
    selector,
    value
  )
}

function dispatchInstallPrompt(shouldReject = false) {
  const event = new Event('beforeinstallprompt', { cancelable: true })
  Object.defineProperties(event, {
    prompt: { value: shouldReject ? Promise.reject.bind(Promise, new Error('Simulated install failure')) : Promise.resolve.bind(Promise) },
    userChoice: { value: Promise.resolve({ outcome: 'dismissed' }) },
  })
  window.dispatchEvent(event)
}

async function assertMetrics(page: Page, engine: NeuralNetworkEngine) {
  const state = engine.getState()
  await waitForEpoch(page, state.epoch)
  const values = await page.$eval('[data-tour="playground-insights"] svg', (element) => {
    const text = element.getAttribute('aria-label') ?? ''
    const match = /Training loss ([^,]+), test loss ([^ ]+) at epoch (\d+)/.exec(text)
    if (!match) throw new Error(`Unexpected loss label: ${text}`)
    return { train: Number(match[1]), test: Number(match[2]), epoch: Number(match[3]) }
  })
  assert.equal(values.epoch, state.epoch)
  assert.ok(Math.abs(values.train - state.loss) <= 0.00051, 'Training loss must match the model')
  assert.ok(state.testLoss !== null && Math.abs(values.test - state.testLoss) <= 0.00051, 'Test loss must match the model')
}

function choosePixel(points: DataPoint[]) {
  const cell = 360 / 48
  for (let column = 2; column < 46; column += 3) for (let row = 2; row < 46; row += 3) {
    const pixelX = Math.floor((column + 0.5) * cell)
    const pixelY = Math.floor((row + 0.5) * cell)
    const farFromPoints = points.every((point) => {
      const x = (point.x + 6) / 12 * 360
      const y = (6 - point.y) / 12 * 360
      return Math.hypot(x - pixelX, y - pixelY) > 10
    })
    if (farFromPoints) {
      return {
        pixelX,
        pixelY,
        x: -6 + (column + 0.5) / 48 * 12,
        y: 6 - (row + 0.5) / 48 * 12,
      }
    }
  }
  throw new Error('No unobstructed heatmap pixel found')
}

async function assertHeatmap(
  page: Page,
  engine: NeuralNetworkEngine,
  points: DataPoint[],
  discretize = false,
  problem: NeuralNetworkProblem = 'classification'
) {
  const pixel = choosePixel(points)
  const prediction = engine.getOutputAt(pixel.x, pixel.y)
  const signed = problem === 'classification' ? prediction * 2 - 1 : prediction
  const level = signed >= 0 ? 1 : -1
  const color = divergingColor(discretize ? level : signed, 1)
  const match = /rgba\((\d+),\s*(\d+),\s*(\d+)/.exec(color)
  if (!match) throw new Error(`Unexpected color: ${color}`)
  const expected = [Number(match[1]), Number(match[2]), Number(match[3])]
  await page.waitForFunction(
    ({ pixelX, pixelY, rgb }) => {
      const canvas = document.querySelector<HTMLCanvasElement>('canvas[aria-label^="Prediction map"]')
      const values = canvas?.getContext('2d')?.getImageData(pixelX, pixelY, 1, 1).data
      return !!values && rgb.every((value, index) => Math.abs(values[index] - value) <= 2)
    },
    { timeout: 10000 },
    { pixelX: pixel.pixelX, pixelY: pixel.pixelY, rgb: expected }
  )
}

async function main() {
  const browser = await puppeteer.launch({ headless: true })
  try {
    const page = await browser.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error instanceof Error ? error.message : String(error)))
    await page.setViewport({ width: 1440, height: 900 })
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem('learn-algo:onboarding:v2', JSON.stringify({
        '/ml': 'dismissed',
        '/ml/neural-network-playground': 'dismissed',
        '/ml/linear-regression': 'dismissed',
      }))
      window.addEventListener('beforeinstallprompt', (event) => event.stopImmediatePropagation(), true)
    })
    await page.setRequestInterception(true)
    page.on('request', (request) => {
      if (request.url().startsWith(`${origin}/`) || request.url().startsWith('data:')) {
        void request.continue()
      } else {
        void request.abort()
      }
    })
    await browser.defaultBrowserContext().overridePermissions(origin, ['clipboard-read', 'clipboard-sanitized-write'])

    await page.goto(`${origin}/ml`, { waitUntil: 'domcontentloaded' })
    const card = await page.waitForSelector(`a[href="${route}"]`)
    assert.ok(card, 'Neural network catalog card should link to the playground')
    const badges = await card.$$eval('span', (elements) => elements.map((element) => element.textContent?.trim()))
    assert.ok(badges.includes('New'))
    assert.ok(!badges.includes('Soon'))
    const upcoming = await page.$eval('a[href="#"]', (element) => element.textContent ?? '')
    assert.ok(upcoming.includes('Time-Series Forecasting') && upcoming.includes('Soon'))
    await card.click()
    await page.waitForSelector('button[aria-label="Play"]', { visible: true })

    await open(page)
    for (const name of ['Circle', 'XOR', 'Gaussian', 'Spiral']) {
      await page.locator(`button[aria-label="${name} dataset"]`).click()
      await page.waitForSelector(`button[aria-label="${name} dataset"][aria-pressed="true"]`)
      await waitForEpoch(page, 0)
    }
    assert.ok(await page.$eval('#nn-data-panel', (element) => element.textContent?.includes('Spiral is challenging')))
    await page.select('select[aria-label="Problem type"]', 'regression')
    for (const name of ['Plane', 'Multi Gaussian']) {
      await page.waitForSelector(`button[aria-label="${name} dataset"]`)
      await page.locator(`button[aria-label="${name} dataset"]`).click()
      await page.waitForSelector(`button[aria-label="${name} dataset"][aria-pressed="true"]`)
    }
    for (const value of ['relu', 'tanh', 'sigmoid', 'linear']) {
      await page.select('select[aria-label="Activation"]', value)
      assert.equal(await page.$eval('select[aria-label="Activation"]', (element) => (element as HTMLSelectElement).value), value)
    }
    for (const value of ['l1', 'l2', 'none']) {
      await page.select('select[aria-label="Regularization"]', value)
      const disabled = await page.$eval('select[aria-label="Regularization rate"]', (element) => (element as HTMLSelectElement).disabled)
      assert.equal(disabled, value === 'none')
    }
    await setRange(page, '#nn-split', 10)
    await page.waitForFunction(() => document.querySelectorAll('select[aria-label="Inspect data point"] optgroup[label="Training"] option').length === 20)
    await setRange(page, '#nn-split', 90)
    await page.waitForFunction(() => document.querySelectorAll('select[aria-label="Inspect data point"] optgroup[label="Test"] option').length === 20)
    await setRange(page, '#nn-noise', 0)
    await setRange(page, '#nn-noise', 50)
    await setRange(page, '#nn-batch', 1)
    await setRange(page, '#nn-batch', 200)

    const generated = generateNeuralNetworkDataset('circle', { noise: 0, seed: 12345 })
    const data = splitTrainTest(generated, 0.5, 12346)
    const engine = new NeuralNetworkEngine({
      points: data.train, testPoints: data.test, problem: 'classification', features: ['x', 'y'],
      batchSize: 10, hiddenLayers: [4, 2], activation: 'tanh', learningRate: 0.03,
      regularization: 'none', regularizationRate: 0, seed: 12345, maxEpochs: 3000, convergenceThreshold: 1e-7,
    })
    await open(page, '?noise=0')
    await assertMetrics(page, engine)
    await assertHeatmap(page, engine, generated)
    for (let epoch = 1; epoch <= 3; epoch++) {
      await page.locator('button[aria-label="Step one epoch"]').click()
      engine.step()
      await waitForEpoch(page, epoch)
    }
    await assertMetrics(page, engine)
    await assertHeatmap(page, engine, generated)
    await page.locator('button[aria-label="Run to stopping point"]').click()
    engine.run()
    await waitForEpoch(page, engine.getState().epoch)
    await assertMetrics(page, engine)
    await assertHeatmap(page, engine, generated)
    await page.select('select[aria-label="Inspect data point"]', 'test:0')
    const prediction = engine.getOutputAt(data.test[0].x, data.test[0].y).toFixed(3)
    await page.waitForFunction((value) => document.querySelector('#nn-output-panel')?.textContent?.includes(`Probability of class 1: ${value}`), {}, prediction)
    await page.locator('button[aria-label="Reset network"]').click()
    engine.reset()
    await assertMetrics(page, engine)
    await assertHeatmap(page, engine, generated)
    await page.locator('::-p-aria(Show test data)').click()
    await page.waitForFunction(() => new URLSearchParams(location.search).get('showTest') === '0')
    assert.equal(await page.$eval('optgroup[label="Test"]', (element) => (element as HTMLOptGroupElement).disabled), true)
    await page.locator('::-p-aria(Discretize output)').click()
    await assertHeatmap(page, engine, generated, true)
    await page.locator('button[aria-label="Inspect hidden layer 1 neuron 1"]').click()
    assert.ok(await page.$('canvas[aria-label^="Selected neuron activation"]'), 'Selecting a neuron should show its activation map')
    const discretizeDisabled = await page.evaluate(() => {
      const inputs = document.querySelectorAll<HTMLInputElement>('#nn-output-panel input[type="checkbox"]')
      return inputs[1]?.disabled
    })
    assert.equal(discretizeDisabled, true, 'Discretization should be disabled for neuron activations')
    await page.locator('button::-p-text(Prediction map)').click()
    await assertHeatmap(page, engine, generated, true)

    await page.locator('button[aria-label="Play"]').click()
    await page.waitForFunction((selector) => Number(document.querySelector(`${selector} strong`)?.textContent) >= 5, {}, controls)
    const beforeRateChange = Number(await page.$eval(`${controls} strong`, (element) => element.textContent))
    await page.select('select[aria-label="Learning rate"]', '0.1')
    await page.waitForFunction((selector, previous) => Number(document.querySelector(`${selector} strong`)?.textContent) > previous, {}, controls, beforeRateChange)
    await page.locator('button[aria-label="Pause training"]').click()
    const paused = Number(await page.$eval(`${controls} strong`, (element) => element.textContent))
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(Number(await page.$eval(`${controls} strong`, (element) => element.textContent)), paused, 'Pause must stop epoch updates')
    await page.locator('button[aria-label="Reset network"]').click()
    await waitForEpoch(page, 0)

    const regressionPoints = generateNeuralNetworkDataset('plane', { noise: 0.1, seed: 12345 })
    const regressionData = splitTrainTest(regressionPoints, 0.5, 12346)
    const regression = new NeuralNetworkEngine({
      points: regressionData.train, testPoints: regressionData.test, problem: 'regression', features: ['x', 'y'],
      batchSize: 10, hiddenLayers: [4, 2], activation: 'tanh', learningRate: 0.03,
      regularization: 'none', regularizationRate: 0, seed: 12345, maxEpochs: 3000, convergenceThreshold: 1e-7,
    })
    await open(page, '?problem=regression&dataset=plane')
    for (let epoch = 1; epoch <= 3; epoch++) {
      await page.locator('button[aria-label="Step one epoch"]').click()
      regression.step()
      await waitForEpoch(page, epoch)
    }
    await assertMetrics(page, regression)
    await assertHeatmap(page, regression, regressionPoints, false, 'regression')
    await page.select('select[aria-label="Inspect data point"]', 'test:0')
    const regressionPrediction = regression.getOutputAt(regressionData.test[0].x, regressionData.test[0].y).toFixed(3)
    await page.waitForFunction((value) => document.querySelector('#nn-output-panel')?.textContent?.includes(`Prediction: ${value}`), {}, regressionPrediction)
    await page.locator('button[aria-label="Run to stopping point"]').click()
    regression.run()
    await assertMetrics(page, regression)
    await page.waitForFunction(() => document.querySelector('[data-tour="playground-controls"]')?.textContent?.includes('loss change is below the threshold'))

    await open(page)
    await page.locator('button[aria-label="Inspect output neuron 1"]').click()
    await page.locator('#nn-parameter').fill('1e308')
    await page.locator('button[type="submit"]').click()
    await page.waitForFunction(() => [...document.querySelectorAll('[role="alert"]')].some((element) => element.textContent?.includes('numerically unstable')))
    assert.equal(await page.$eval('#nn-parameter', (element) => element.getAttribute('aria-invalid')), 'true')
    assert.equal(await page.$eval('#nn-parameter', (element) => element.getAttribute('aria-describedby')), 'nn-parameter-error')
    await page.locator('#nn-parameter').fill('100')
    await page.locator('button[type="submit"]').click()
    const before = Number(await page.$eval(`${output} strong`, (element) => element.textContent))
    await page.locator('button[aria-label="Step one epoch"]').click()
    await waitForEpoch(page, 1)
    const after = Number(await page.$eval(`${output} strong`, (element) => element.textContent))
    assert.ok(after < before, 'Saturated predictions should continue improving')
    assert.equal(await page.$eval('button[aria-label="Step one epoch"]', (element) => (element as HTMLButtonElement).disabled), false)

    await open(page, '?activation=relu&reg=l2&regRate=10&lr=10')
    await page.locator('button[aria-label="Run to stopping point"]').click()
    await page.waitForFunction(() => [...document.querySelectorAll('[role="alert"]')].some((element) => element.textContent?.includes('Training diverged')))
    const divergence = await page.$eval(`${output} strong`, (element) => Number(element.textContent))
    assert.ok(Number.isFinite(divergence), 'Divergence must keep the last valid metrics')
    await page.select('select[aria-label="Learning rate"]', '0.001')
    await page.waitForFunction(() => ![...document.querySelectorAll('[role="alert"]')].some((element) => element.textContent?.includes('Training diverged')))
    assert.equal(await page.$eval('button[aria-label="Play"]', (element) => (element as HTMLButtonElement).disabled), false)

    await open(page, '?layers=8-8-8-8-8-8&features=x,y,x2,y2,xy,sinX,sinY&batch=1&lr=0.00001&activation=relu')
    await page.locator('button[aria-label="Run to stopping point"]').click()
    await page.waitForSelector('button[aria-label="Pause training"]')
    await page.locator('button[aria-label="Pause training"]').click()
    await waitForEpoch(page, 0)
    await new Promise((resolve) => setTimeout(resolve, 300))
    await waitForEpoch(page, 0)
    const largestStepStart = Date.now()
    await page.locator('button[aria-label="Step one epoch"]').click()
    await waitForEpoch(page, 1)
    console.log(`Largest network step: ${Date.now() - largestStepStart} ms`)
    await page.locator('button[aria-label="Play"]').click()
    await page.waitForSelector('button[aria-label="Pause training"]')
    assert.equal(await page.$eval('button[aria-label="Circle dataset"]', (element) => (element as HTMLButtonElement).disabled), true)
    await page.locator('button[aria-label="Toggle theme"]').click()
    await page.locator('button[aria-label="Pause training"]').click()

    await open(page, '?dataset=xor&noise=0.5&layers=none&features=x2&showTest=0')
    await page.waitForSelector('button[aria-label="XOR dataset"][aria-pressed="true"]')
    await page.evaluate(() => {
      history.pushState(history.state, '', '?activation=relu')
      window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
    })
    await page.waitForSelector('button[aria-label="Circle dataset"][aria-pressed="true"]')
    assert.equal(await page.$eval('#nn-noise', (element) => (element as HTMLInputElement).value), '10', 'History navigation should restore omitted defaults')
    const restoredDefaults = await page.evaluate(() => ({
      layers: document.querySelector('#nn-network-panel')?.textContent?.includes('Hidden layers: 2'),
      features: [...document.querySelectorAll<HTMLInputElement>('#nn-data-panel input[type="checkbox"]')].map((input) => input.checked),
      showTest: document.querySelector<HTMLInputElement>('#nn-output-panel input[type="checkbox"]')?.checked,
    }))
    assert.equal(restoredDefaults.layers, true)
    assert.deepEqual(restoredDefaults.features, [true, true, false, false, false, false, false])
    assert.equal(restoredDefaults.showTest, true)
    await page.goBack()
    await page.waitForSelector('button[aria-label="XOR dataset"][aria-pressed="true"]')
    assert.equal(await page.$eval('#nn-noise', (element) => (element as HTMLInputElement).value), '50')
    assert.ok(await page.$eval('#nn-network-panel', (element) => element.textContent?.includes('Hidden layers: 0')))
    await page.goForward()
    await page.waitForSelector('button[aria-label="Circle dataset"][aria-pressed="true"]')

    await open(page, '?dataset=xor&noise=0.5&seed=4294967295&batch=1&lr=0.00001&activation=relu&reg=l2&regRate=10&layers=none&features=x2&testRatio=0.9&showTest=0&discretize=1')
    await page.waitForSelector('button[aria-label="XOR dataset"][aria-pressed="true"]')
    assert.equal(await page.$eval('select[aria-label="Learning rate"]', (element) => (element as HTMLSelectElement).value), '0.00001')
    assert.equal(await page.$eval('select[aria-label="Regularization rate"]', (element) => (element as HTMLSelectElement).value), '10')
    assert.equal(await page.$eval('#nn-batch', (element) => (element as HTMLInputElement).value), '1')
    assert.equal(await page.$eval('#nn-split', (element) => (element as HTMLInputElement).value), '10')
    assert.equal(await page.$eval('input[type="checkbox"][disabled]', (element) => (element as HTMLInputElement).checked), true)
    await page.locator('button[aria-label="Copy share link"]').click()
    await page.waitForFunction(() => document.querySelector('button[aria-label="Copy share link"]')?.getAttribute('title') === 'Link copied!')
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), page.url(), 'Share button should copy the current settings')
    await page.locator('button::-p-text(Regenerate data)').click()
    await page.waitForFunction(() => document.querySelector('#nn-data-panel')?.textContent?.includes('Seed: 0'))
    const shared = page.url()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.querySelector('#nn-data-panel')?.textContent?.includes('Seed: 0'))
    assert.equal(page.url(), shared, 'Shared configuration should round-trip')

    await open(page, '?dataset=unknown&noise=NaN&seed=-1&batch=0&lr=invalid&activation=invalid&reg=invalid&regRate=NaN&layers=1--2&features=invalid&testRatio=Infinity&showTest=invalid&discretize=invalid')
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#nn-batch')?.value === '1')
    const invalidSettings = await page.evaluate(() => ({
      circle: document.querySelector('button[aria-label="Circle dataset"]')?.getAttribute('aria-pressed'),
      noise: document.querySelector<HTMLInputElement>('#nn-noise')?.value,
      batch: document.querySelector<HTMLInputElement>('#nn-batch')?.value,
      split: document.querySelector<HTMLInputElement>('#nn-split')?.value,
      rate: document.querySelector<HTMLSelectElement>('select[aria-label="Learning rate"]')?.value,
      activation: document.querySelector<HTMLSelectElement>('select[aria-label="Activation"]')?.value,
      dataText: document.querySelector('#nn-data-panel')?.textContent,
      networkText: document.querySelector('#nn-network-panel')?.textContent,
      features: [...document.querySelectorAll<HTMLInputElement>('#nn-data-panel input[type="checkbox"]')].map((element) => element.checked),
      outputOptions: [...document.querySelectorAll<HTMLInputElement>('#nn-output-panel input[type="checkbox"]')].map((element) => element.checked),
    }))
    assert.equal(invalidSettings.circle, 'true')
    assert.equal(invalidSettings.noise, '10')
    assert.equal(invalidSettings.batch, '1')
    assert.equal(invalidSettings.split, '50')
    assert.equal(invalidSettings.rate, '0.03')
    assert.equal(invalidSettings.activation, 'tanh')
    assert.ok(invalidSettings.dataText?.includes('Seed: 0'))
    assert.ok(invalidSettings.networkText?.includes('Hidden layers: 2'))
    assert.deepEqual(invalidSettings.features, [true, true, false, false, false, false, false])
    assert.deepEqual(invalidSettings.outputOptions, [true, false])

    await page.setViewport({ width: 390, height: 844 })
    await browser.defaultBrowserContext().overridePermissions(origin, [])
    await page.locator('button[aria-label="Copy share link"]').click()
    await page.waitForFunction(() => [...document.querySelectorAll('[role="alert"]')].some((element) => element.textContent?.includes('Could not copy the link')))
    const alertBounds = await page.$eval('p[role="alert"]', (element) => {
      const rect = element.getBoundingClientRect()
      return { left: rect.left, right: rect.right, viewportWidth: innerWidth }
    })
    assert.ok(alertBounds.left >= 0 && alertBounds.right <= alertBounds.viewportWidth, 'Clipboard error should remain visible on mobile')
    await page.waitForSelector('p[role="alert"]', { hidden: true, timeout: 7000 })
    await page.locator('button[aria-label="How It Works"]').click()
    await page.waitForSelector('[role="dialog"][aria-label="Understanding Neural Networks"]')
    await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.textContent?.includes('Mini-batch'))
    // Code blocks scroll horizontally on narrow screens; the block itself is not a tab stop.
    await page.evaluate(() => {
      const block = document.querySelector<HTMLElement>('[role="dialog"] pre')
      if (block) block.scrollLeft = 40
    })
    await page.keyboard.press('Escape')
    await page.waitForSelector('[role="dialog"]', { hidden: true })
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'How It Works', 'Closing theory should restore focus')

    await page.setViewport({ width: 1440, height: 900 })
    await page.goto(`${origin}/ml/linear-regression?lr=0.1&iters=500`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() =>
      document.querySelector<HTMLInputElement>('[data-tour="playground-parameters"] input')?.value === '0.1' &&
      document.querySelector<HTMLInputElement>('input[type="number"][max="500"]')?.value === '500'
    )
    await page.evaluate(() => {
      history.pushState(history.state, '', '?iters=200')
      window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
    })
    await page.waitForFunction(() =>
      document.querySelector<HTMLInputElement>('[data-tour="playground-parameters"] input')?.value === '0.01' &&
      document.querySelector<HTMLInputElement>('input[type="number"][max="500"]')?.value === '200'
    )
    await page.locator('button[aria-label="How It Works"]').click()
    await page.waitForSelector('[role="dialog"][aria-label="Understanding Linear Regression"]')
    await page.keyboard.press('Escape')
    await page.waitForSelector('[role="dialog"]', { hidden: true })
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'How It Works', 'Shared theory dialog should restore focus')

    const installPage = await browser.newPage()
    try {
      installPage.on('pageerror', (error) => pageErrors.push(error instanceof Error ? error.message : String(error)))
      await installPage.setViewport({ width: 390, height: 844 })
      await installPage.evaluateOnNewDocument(() => {
        localStorage.setItem('learn-algo:onboarding:v2', JSON.stringify({
          '/ml/neural-network-playground': 'dismissed',
        }))
      })
      await installPage.setRequestInterception(true)
      installPage.on('request', (request) => {
        if (request.url().startsWith(`${origin}/`) || request.url().startsWith('data:')) {
          void request.continue()
        } else {
          void request.abort()
        }
      })
      await installPage.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' })
      await installPage.waitForSelector('#nn-network-panel')
      await installPage.evaluate(() => localStorage.removeItem('pwa-install-dismissed'))
      for (let attempt = 0; attempt < 20; attempt++) {
        await installPage.evaluate(dispatchInstallPrompt)
        if (await installPage.$('button[aria-label="Dismiss install prompt"]')) break
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      await installPage.waitForSelector('button[aria-label="Dismiss install prompt"]', { visible: true })
      await installPage.locator('button::-p-text(Not now)').click()
      await installPage.waitForSelector('button[aria-label="Dismiss install prompt"]', { hidden: true })
      assert.ok(await installPage.evaluate(() => localStorage.getItem('pwa-install-dismissed')), 'Install prompt dismissal should be saved')
      await installPage.evaluate(dispatchInstallPrompt)
      await new Promise((resolve) => setTimeout(resolve, 500))
      assert.equal(await installPage.$('button[aria-label="Dismiss install prompt"]'), null, 'Dismissed install prompt should not reappear')
      await installPage.reload({ waitUntil: 'domcontentloaded' })
      await installPage.waitForSelector('#nn-network-panel')
      await installPage.evaluate(dispatchInstallPrompt)
      await new Promise((resolve) => setTimeout(resolve, 500))
      assert.equal(await installPage.$('button[aria-label="Dismiss install prompt"]'), null, 'Dismissal should survive reload')
      await installPage.evaluate(() => {
        localStorage.setItem('pwa-install-dismissed', String(Date.now() - 8 * 24 * 60 * 60 * 1000))
      })
      await installPage.evaluate(dispatchInstallPrompt, true)
      await installPage.waitForSelector('button[aria-label="Dismiss install prompt"]', { visible: true })
      await installPage.locator('button::-p-text(Install)').click()
      await installPage.waitForFunction(() => [...document.querySelectorAll('[role="alert"]')].some((element) => element.textContent?.includes('Could not start installation')))
      await installPage.evaluate(dispatchInstallPrompt)
      await installPage.waitForFunction(() => ![...document.querySelectorAll('[role="alert"]')].some((element) => element.textContent?.includes('Could not start installation')))
      await installPage.locator('button::-p-text(Install)').click()
      await installPage.waitForSelector('button[aria-label="Dismiss install prompt"]', { hidden: true })
      await installPage.evaluate(dispatchInstallPrompt)
      await installPage.waitForSelector('button[aria-label="Dismiss install prompt"]', { visible: true })
      await installPage.locator('button[aria-label="Dismiss install prompt"]').click()
      await installPage.waitForSelector('button[aria-label="Dismiss install prompt"]', { hidden: true })
    } finally {
      await installPage.close()
    }

    assert.deepEqual(pageErrors, [], 'Browser should not raise uncaught errors')
    console.log('Neural-network browser scenario checks passed.')
  } finally {
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error('Neural-network browser scenario checks failed:', error)
  process.exitCode = 1
})
