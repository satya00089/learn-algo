/**
 * Run against a local server with npm run test:cnn-browser.
 * CNN_TEST_URL defaults to http://127.0.0.1:3000.
 */
import assert from 'node:assert/strict'
import puppeteer, { type Page } from 'puppeteer'
import { createAutoencoderDataset, type AutoencoderSample } from '../data/autoencoderDataset'
import { createCNNDataset } from '../data/cnnDataset'
import { CNN_CLASSES, CNNEngine, type CNNConfig } from '../engines/CNNEngine'

const origin = new URL(process.env.CNN_TEST_URL ?? 'http://127.0.0.1:3000').origin
const route = '/ml/cnn-playground'

function createConfig(seed = 12345, noise = 0.1, filters = 4, learningRate = 0.1): CNNConfig {
  const dataset = createAutoencoderDataset(seed, noise)
  return { ...dataset, filters, learningRate, seed, batchSize: 8, maxEpochs: 200 }
}

function createDigitConfig(seed = 12345, noise = 0, filters = 4, learningRate = 0.1): CNNConfig {
  const dataset = createCNNDataset('digits', seed, noise)
  return { train: dataset.train, test: dataset.test, classes: dataset.classes, filters, learningRate, seed, batchSize: 8, maxEpochs: 200 }
}

async function pickImage(page: Page, sample: AutoencoderSample) {
  if (await page.$eval('#cnn-class', (element) => (element as HTMLSelectElement).value) !== sample.family) {
    await page.select('#cnn-class', sample.family)
  }
  await page.locator(`[data-testid="cnn-image-picker"] [data-image-id="${sample.id}"]`).click()
  await page.waitForSelector(`[data-image-id="${sample.id}"][aria-pressed="true"]`)
}

// The single window control is a slider over feature-map positions (row-major, 0-based).
async function setWindow(page: Page, position: number) {
  await page.evaluate((value) => {
    const slider = document.getElementById('cnn-window') as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(slider, String(value))
    slider.dispatchEvent(new Event('input', { bubbles: true }))
  }, position)
}

// Pin the window (pause if playing) so displayed values can be compared with the engine.
async function freezeWindow(page: Page, row: number, column: number) {
  const play = await page.$('button[aria-label="Pause window"]')
  if (play) await play.click()
  await setWindow(page, row * 6 + column)
  await new Promise((resolve) => setTimeout(resolve, 350))
}

function windowPosition(page: Page): Promise<number> {
  return page.$eval('#cnn-window', (element) => Number((element as HTMLInputElement).value))
}

async function waitForEpoch(page: Page, epoch: number) {
  await page.waitForFunction(
    (value) => Number(document.querySelector('[data-testid="cnn-epoch"]')?.textContent) === value,
    { timeout: 120000 },
    epoch
  )
}

async function assertModelDisplay(page: Page, engine: CNNEngine, sample: AutoencoderSample, filter = 0, row = 2, column = 2,
  classes: readonly string[] = CNN_CLASSES) {
  await freezeWindow(page, row, column)
  const state = engine.getState()
  await waitForEpoch(page, state.epoch)
  const chart = await page.$eval('[data-tour="playground-insights"] svg', (element) => element.getAttribute('aria-label'))
  assert.equal(chart, `Training loss ${state.trainLoss.toFixed(3)}, test loss ${state.testLoss.toFixed(3)} at epoch ${state.epoch}`)
  assert.equal(await page.$eval('[data-testid="cnn-test-accuracy"]', (element) => element.textContent), `${(state.testAccuracy * 100).toFixed(1)}%`)
  const result = engine.forward(sample.input)
  const predicted = result.probabilities.indexOf(Math.max(...result.probabilities))
  assert.equal(await page.$eval('[data-testid="cnn-prediction"]', (element) => element.textContent), classes[predicted])
  const displayedProbabilities = await page.$$eval('ol[aria-label="Class probabilities"] li', (elements) =>
    elements.map((element) => element.textContent?.trim()))
  assert.deepEqual(displayedProbabilities, classes.map((name, index) => `${name}${(result.probabilities[index] * 100).toFixed(1)}%`))
  for (const [testId, values] of [
    ['cnn-convolution-map', result.convolution[filter]],
    ['cnn-relu-map', result.activation[filter]],
    ['cnn-pool-map', result.pooled[filter]],
  ] as const) {
    const displayed = await page.$$eval(`[data-testid="${testId}"] span`, (elements) =>
      elements.map((element) => Number((element as HTMLElement).dataset.value)))
    assert.equal(displayed.length, values.length)
    assert.ok(displayed.every((value, index) => Math.abs(value - values[index]) < 1e-10), `${testId} must show actual model values`)
  }
  const patch = Array.from({ length: 9 }, (_, index) =>
    sample.input[(row + Math.floor(index / 3)) * 8 + column + index % 3])
  const displayedPatch = await page.$$eval('[data-testid="cnn-input-patch"] span', (elements) =>
    elements.map((element) => Number(element.textContent)))
  assert.deepEqual(displayedPatch, patch)
  assert.equal(await page.$eval('[data-testid="cnn-convolution-equation"] strong', (element) => element.textContent),
    result.convolution[filter][row * 6 + column].toFixed(3))
  const selectedConvolution = await page.$eval('[data-testid="cnn-convolution-map"] [data-selected="true"]',
    (element) => Number((element as HTMLElement).dataset.value))
  assert.ok(Math.abs(selectedConvolution - result.convolution[filter][row * 6 + column]) < 1e-10)
  const selectedPool = await page.$eval('[data-testid="cnn-pool-map"] [data-selected="true"]',
    (element) => Number((element as HTMLElement).dataset.value))
  assert.ok(Math.abs(selectedPool - result.pooled[filter][Math.floor(row / 2) * 3 + Math.floor(column / 2)]) < 1e-10)
  const overlay = await page.$eval('[data-testid="cnn-input"], [data-testid="cnn-draw-pad"]', (element) => {
    const grid = element.firstElementChild
    const window = grid?.querySelector('div')
    if (!grid || !window) throw new Error('Missing input window')
    const gridRect = grid.getBoundingClientRect()
    const rect = window.getBoundingClientRect()
    return { left: rect.left - gridRect.left, top: rect.top - gridRect.top, width: rect.width, height: rect.height, gridWidth: gridRect.width, gridHeight: gridRect.height }
  })
  assert.ok(overlay.gridWidth > 0 && overlay.gridHeight > 0, 'Input pixels must remain visible')
  assert.ok(Math.abs(overlay.left - column / 8 * overlay.gridWidth) < 1)
  assert.ok(Math.abs(overlay.top - row / 8 * overlay.gridHeight) < 1)
  assert.ok(Math.abs(overlay.width - 3 / 8 * overlay.gridWidth) < 1)
  assert.ok(Math.abs(overlay.height - 3 / 8 * overlay.gridHeight) < 1)
}

async function assertNoOuterScroll(page: Page, width: number, height: number) {
  await page.setViewport({ width, height, isMobile: width < 600, hasTouch: width < 600 })
  await page.waitForFunction((w, h) => innerWidth === w && innerHeight === h, {}, width, height)
  const size = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
  }))
  assert.equal(size.width, width, 'Playground should not scroll horizontally')
  assert.equal(size.height, height, 'Playground should not scroll vertically')
}

async function main() {
  const browser = await puppeteer.launch({ headless: true })
  try {
    const page = await browser.newPage()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error instanceof Error ? error.message : String(error)))
    await page.setViewport({ width: 1440, height: 900 })
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem('learn-algo:onboarding:v2', JSON.stringify({
        '/ml': 'dismissed',
        '/ml/cnn-playground': 'dismissed',
      }))
      window.addEventListener('beforeinstallprompt', (event) => event.stopImmediatePropagation(), true)
    })
    await page.setRequestInterception(true)
    page.on('request', (request) => {
      if (request.url().startsWith(`${origin}/`) || request.url().startsWith('data:')) void request.continue()
      else void request.abort()
    })

    await page.goto(`${origin}/ml`, { waitUntil: 'networkidle2', timeout: 90000 })
    for (const name of ['LSTM Playground', 'Autoencoder Playground', 'CNN Playground']) {
      await page.waitForFunction((title) => Array.from(document.querySelectorAll('a[href="#"]'))
        .some((link) => link.textContent?.includes(title) && link.textContent?.includes('Soon') &&
          link.getAttribute('aria-disabled') === 'true' && link.getAttribute('tabindex') === '-1'), {}, name)
    }
    // Soon: the catalog card is disabled, but the route still works when opened directly.
    assert.equal(await page.$(`a[href="${route}"]`), null, 'A Soon playground must not link from the catalog')
    await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded', timeout: 90000 })
    await page.waitForSelector('button[aria-label="Step one epoch"]', { visible: true, timeout: 90000 })
    assert.match(await page.title(), /CNN Playground/)
    assert.equal(await page.$eval('link[rel="canonical"]', (element) => element.getAttribute('href')), 'https://www.learn-algo.com/ml/cnn-playground')
    const architectureWidth = await page.$eval('[data-testid="cnn-architecture"]', (element) => ({
      width: element.getBoundingClientRect().width,
      container: element.parentElement?.getBoundingClientRect().width ?? 0,
    }))
    assert.ok(architectureWidth.width >= architectureWidth.container * 0.9, 'Architecture explanation should span the visualization')
    await page.setViewport({ width: 1366, height: 768 })
    const panelsFit = await page.evaluate(() => ['data', 'convolution', 'prediction'].every((name) => {
      const panel = document.querySelector<HTMLElement>(`#cnn-${name}-panel`)
      return !!panel && panel.scrollHeight <= panel.clientHeight + 1
    }))
    assert.ok(panelsFit, 'Default desktop panels should fit without inner scrolling')
    await page.setViewport({ width: 1440, height: 900 })

    const config = createConfig()
    const engine = new CNNEngine(config)
    const sample = config.test[0]
    await assertModelDisplay(page, engine, sample)
    await page.evaluate(() => {
      const step = document.querySelector<HTMLButtonElement>('button[aria-label="Step one epoch"]')
      if (!step) throw new Error('Missing step button')
      step.click()
      step.click()
    })
    engine.step()
    await assertModelDisplay(page, engine, sample)
    await page.select('select[aria-label="Selected filter"]', '1')
    await freezeWindow(page, 5, 5)
    await assertModelDisplay(page, engine, sample, 1, 5, 5)
    await pickImage(page, config.train[0])
    await assertModelDisplay(page, engine, config.train[0], 1, 5, 5)

    await page.focus('#cnn-noise')
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => new URLSearchParams(location.search).get('noise') === '15')
    await waitForEpoch(page, 0)
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'cnn-noise')
    const noisyConfig = createConfig(12345, 0.15)
    const noisySample = [...noisyConfig.train, ...noisyConfig.test].find((item) => item.id === config.train[0].id)
    assert.ok(noisySample)
    await assertModelDisplay(page, new CNNEngine(noisyConfig), noisySample, 0, 5, 5)
    await page.focus('#cnn-filters')
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => new URLSearchParams(location.search).get('filters') === '5')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'cnn-filters')
    assert.equal(await page.$$eval('select[aria-label="Selected filter"] option', (elements) => elements.length), 5)
    await page.focus('#cnn-rate')
    await page.select('#cnn-rate', '0.3')
    await page.waitForFunction(() => new URLSearchParams(location.search).get('lr') === '0.3')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'cnn-rate')
    await page.evaluate(() => {
      const button = Array.from(document.querySelectorAll('button')).find((item) => item.textContent?.trim() === 'Regenerate data')
      if (!button) throw new Error('Missing regenerate button')
      button.click()
    })
    await page.waitForFunction(() => new URLSearchParams(location.search).get('seed') === '12346')
    await page.evaluate(`Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: function (text) { document.documentElement.dataset.copiedUrl = text; return Promise.resolve() } }
    })`)
    await page.locator('button[aria-label="Copy share link"]').click()
    await page.waitForFunction(() => document.querySelector('button[aria-label="Copy share link"]')?.getAttribute('title') === 'Link copied!')
    const copied = await page.evaluate(() => document.documentElement.dataset.copiedUrl)
    assert.ok(copied)
    assert.equal(copied, page.url())
    assert.deepEqual([...new URL(copied).searchParams.keys()].sort((a, b) => a.localeCompare(b)), ['filters', 'lr', 'noise', 'seed'])
    await page.reload({ waitUntil: 'networkidle2' })
    await page.waitForSelector('#cnn-rate')
    assert.equal(await page.$eval('#cnn-noise', (element) => (element as HTMLInputElement).value), '15')
    assert.equal(await page.$eval('#cnn-filters', (element) => (element as HTMLInputElement).value), '5')
    assert.equal(await page.$eval('#cnn-rate', (element) => (element as HTMLSelectElement).value), '0.3')
    await waitForEpoch(page, 0)
    const restoredConfig = createConfig(12346, 0.15, 5, 0.3)
    await assertModelDisplay(page, new CNNEngine(restoredConfig), restoredConfig.test[0])

    await page.locator('button[aria-label="Play"]').click()
    await page.waitForFunction(() => Number(document.querySelector('[data-testid="cnn-epoch"]')?.textContent) >= 2, { timeout: 30000 })
    for (const selector of ['#cnn-noise', '#cnn-filters', '#cnn-rate']) {
      assert.equal(await page.$eval(selector, (element) => (element as HTMLInputElement | HTMLSelectElement).disabled), true)
    }
    await pickImage(page, restoredConfig.test[1])
    await page.locator('button[aria-label="Pause training"]').click()
    const pausedAt = await page.$eval('[data-testid="cnn-epoch"]', (element) => Number(element.textContent))
    await new Promise((resolve) => setTimeout(resolve, 400))
    await waitForEpoch(page, pausedAt)
    const pausedModel = new CNNEngine(restoredConfig)
    for (let epoch = 0; epoch < pausedAt; epoch++) pausedModel.step()
    await assertModelDisplay(page, pausedModel, restoredConfig.test[1])
    await page.locator('button[aria-label="Play"]').click()
    await page.waitForFunction((epoch) => Number(document.querySelector('[data-testid="cnn-epoch"]')?.textContent) > epoch, { timeout: 30000 }, pausedAt)
    await page.locator('button[aria-label="Pause training"]').click()
    await page.locator('button[aria-label="Run to epoch limit"]').click()
    await page.waitForSelector('button[aria-label="Pause training"]')
    await page.locator('button[aria-label="Reset CNN"]').click()
    await waitForEpoch(page, 0)
    await new Promise((resolve) => setTimeout(resolve, 400))
    await waitForEpoch(page, 0)
    await page.locator('button[aria-label="Run to epoch limit"]').click()
    await page.waitForFunction(() => Number(document.querySelector('[data-testid="cnn-epoch"]')?.textContent) === 200, { timeout: 90000 })
    await page.waitForFunction(() => document.querySelector('[data-tour="playground-controls"] output')?.textContent === 'Epoch limit reached')
    await page.locator('button[aria-label="Reset CNN"]').click()
    await waitForEpoch(page, 0)

    await page.locator('button[aria-label="How It Works"]').click()
    await page.waitForFunction(() => document.body.textContent?.includes('From image to prediction'))
    await page.evaluate(() => {
      const theory = document.querySelector<HTMLElement>('[aria-label="Theory content"]')
      if (theory) theory.scrollTop += 200
    })
    await page.waitForFunction(() => (document.querySelector('[aria-label="Theory content"]')?.scrollTop ?? 0) > 0)
    await page.keyboard.press('Escape')
    await page.waitForSelector('[role="dialog"][aria-label="Understanding CNNs"]', { hidden: true })
    await page.locator('button[aria-label="Toggle related algorithms"]').click()
    await page.waitForSelector('a[href="/ml/neural-network-playground"]')
    await page.locator('button[aria-label="Toggle related algorithms"]').click()

    // Image picker: short class list + 12 thumbnails, never a 72-option list; held-out images are marked.
    await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[data-testid="cnn-image-picker"]')
    assert.equal(await page.$$eval('#cnn-class option', (options) => options.length), 6)
    assert.equal(await page.$$eval('[data-testid="cnn-image-picker"] button', (buttons) => buttons.length), 12)
    assert.equal(await page.$$eval('[data-testid="cnn-image-picker"] button[aria-label*="held-out"]', (buttons) => buttons.length), 3)
    assert.equal(await page.$$eval('#cnn-data-panel select', (selects) => selects.filter((select) => !select.id || !select.name).length), 0)
    assert.ok(!(await page.$eval('[data-testid="cnn-kernel"]', (element) => element.textContent ?? '')).includes('-0.00'))
    await page.select('#cnn-class', 'Box')
    await page.waitForFunction(() => document.querySelector('[data-testid="cnn-input"]')?.getAttribute('aria-label')?.startsWith('Noisy Box'))

    // Real handwritten digits: separate dataset, ten classes, shareable and fully wired to the model display.
    await page.goto(`${origin}${route}?data=digits&noise=0`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.querySelector('[data-testid="cnn-architecture"]')?.textContent?.includes('10 classes'))
    const digitConfig = createDigitConfig()
    const digitEngine = new CNNEngine(digitConfig)
    await assertModelDisplay(page, digitEngine, digitConfig.test[0], 0, 2, 2, digitConfig.classes)
    assert.equal(await page.$$eval('#cnn-class option', (options) => options.length), 10)
    await page.locator('button[aria-label="Step one epoch"]').click()
    digitEngine.step()
    await assertModelDisplay(page, digitEngine, digitConfig.test[0], 0, 2, 2, digitConfig.classes)
    await pickImage(page, digitConfig.train[0])
    await assertModelDisplay(page, digitEngine, digitConfig.train[0], 0, 2, 2, digitConfig.classes)
    await page.locator('[aria-label="Image dataset"] button[aria-pressed="false"]').click()
    await page.waitForFunction(() => !new URLSearchParams(location.search).has('data'))
    await page.waitForFunction(() => document.querySelector('[data-testid="cnn-architecture"]')?.textContent?.includes('6 classes'))
    await waitForEpoch(page, 0)

    // One window control: starts paused at the top-left, Play sweeps left to right then top to bottom, the slider is the only control.
    await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#cnn-window')
    assert.equal(await windowPosition(page), 0, 'the window starts at the top-left')
    assert.equal(await page.$eval('[data-testid="cnn-window-readout"]', (element) => element.textContent?.trim()), '1 / 36')
    assert.equal(await page.$$eval('select[aria-label="Window row"], select[aria-label="Window column"], button[aria-label="Next window"], button[aria-label="Previous window"]', (nodes) => nodes.length), 0,
      'the window has a single control')
    await new Promise((resolve) => setTimeout(resolve, 1000))
    assert.equal(await windowPosition(page), 0, 'the window stays still until Play is pressed')
    await page.locator('button[aria-label="Play window"]').click()
    const visited = [await windowPosition(page)]
    for (let step = 0; step < 6; step++) {
      const previous = visited.at(-1) ?? 0
      await page.waitForFunction((last) => Number((document.getElementById('cnn-window') as HTMLInputElement)?.value) !== last,
        { polling: 50, timeout: 5000 }, previous)
      visited.push(await windowPosition(page))
    }
    // Raster order: each tick moves forward (a slow headless tick may skip a position, never go back).
    visited.slice(1).forEach((value, index) => {
      const delta = (value - visited[index] + 36) % 36
      assert.ok(delta >= 1 && delta <= 3, `window must sweep forward in raster order: ${visited}`)
    })
    await page.locator('button[aria-label="Pause window"]').click()
    const parked = await windowPosition(page)
    await new Promise((resolve) => setTimeout(resolve, 1000))
    assert.equal(await windowPosition(page), parked, 'pausing must hold the window')
    await page.focus('#cnn-window')
    await page.keyboard.press('ArrowRight')
    assert.equal(await windowPosition(page), parked + 1, 'the slider steps one position at a time')
    await setWindow(page, 35)
    assert.equal(await page.$eval('[data-testid="cnn-window-readout"]', (element) => element.textContent?.trim()), '36 / 36')
    assert.match(await page.$eval('fieldset[aria-label="Window position"]', (element) => element.textContent ?? ''), /row 6, column 6/)
    await setWindow(page, 0)

    // Padding: a 1 px border gives 8x8 maps and 4x4 pools; the window can start outside the image.
    await page.goto(`${origin}${route}?pad=1`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#cnn-padding')
    assert.equal(await page.$eval('#cnn-padding', (element) => (element as HTMLSelectElement).value), '1')
    await page.waitForFunction(() => document.querySelector('[data-testid="cnn-architecture"]')?.textContent?.includes('1 px padding'))
    assert.match(await page.$eval('#cnn-convolution-panel', (element) => element.textContent ?? ''), /Convolution 8×8/)
    assert.match(await page.$eval('#cnn-convolution-panel', (element) => element.textContent ?? ''), /Max pool 4×4/)
    assert.equal(await page.$eval('[data-testid="cnn-window-readout"]', (element) => element.textContent?.trim()), '1 / 64')
    assert.equal(await page.$eval('#cnn-window', (element) => (element as HTMLInputElement).max), '63')
    assert.match(await page.$eval('#cnn-prediction-panel', (element) => element.textContent ?? ''), /Trainable parameters: 430/)
    const paddedConfig: CNNConfig = { ...createConfig(), padding: 1 }
    const paddedEngine = new CNNEngine(paddedConfig)
    const displayedMap = () => page.$$eval('[data-testid="cnn-convolution-map"] span', (elements) =>
      elements.map((element) => Number((element as HTMLElement).dataset.value)))
    const sampleInput = paddedConfig.test[0].input
    const untrainedMap = paddedEngine.forward(sampleInput).convolution[0]
    const before = await displayedMap()
    assert.equal(before.length, 64)
    assert.ok(before.every((value, index) => Math.abs(value - untrainedMap[index]) < 1e-10), 'padded map must show model values')
    await page.locator('button[aria-label="Run to epoch limit"]').click()
    await waitForEpoch(page, 200)
    for (let epoch = 0; epoch < 200; epoch++) paddedEngine.step()
    const trainedMap = paddedEngine.forward(sampleInput).convolution[0]
    const after = await displayedMap()
    assert.ok(after.every((value, index) => Math.abs(value - trainedMap[index]) < 1e-10), 'trained padded map must match the engine')
    assert.equal(await page.$eval('[data-testid="cnn-window-readout"]', (element) => element.textContent?.trim()), '1 / 64')
    await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#cnn-window')

    // Draw your own: real pointer drags on the 8x8 canvas feed the trained model live.
    await page.setViewport({ width: 1440, height: 900 })
    await page.goto(`${origin}${route}?data=digits&noise=0`, { waitUntil: 'domcontentloaded' })
    const drawConfig = createDigitConfig()
    const drawEngine = new CNNEngine(drawConfig)
    await page.waitForSelector('button[aria-label="Run to epoch limit"]')
    await page.locator('button[aria-label="Run to epoch limit"]').click()
    await waitForEpoch(page, 200)
    for (let epoch = 0; epoch < 200; epoch++) drawEngine.step()
    await page.locator('[aria-label="Image source"] button[aria-pressed="false"]').click()
    await page.waitForSelector('[data-testid="cnn-draw-pad"]')
    assert.equal(await page.$$eval('[data-cell]', (cells) => cells.length), 64)
    assert.match(await page.$eval('#cnn-prediction-panel', (element) => element.textContent ?? ''), /canvas is blank/)
    const readPad = () => page.$$eval('[data-cell]', (cells) => cells.map((cell) => Number((cell as HTMLElement).dataset.value)))
    const padBox = await (await page.$('[data-testid="cnn-draw-pad"]'))!.boundingBox()
    assert.ok(padBox)
    const cellPoint = (cellRow: number, cellColumn: number) => ({
      x: padBox.x + (cellColumn + 0.5) / 8 * padBox.width,
      y: padBox.y + (cellRow + 0.5) / 8 * padBox.height,
    })
    const start = cellPoint(1, 3)
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    for (const [r, c] of [[1, 4], [2, 5], [3, 5], [4, 5], [5, 5], [6, 4], [6, 3], [5, 2], [4, 2], [3, 2], [2, 2], [1, 3]]) {
      const point = cellPoint(r, c)
      await page.mouse.move(point.x, point.y, { steps: 3 })
    }
    await page.mouse.up()
    const drawn = await readPad()
    assert.ok(drawn.filter((value) => value === 1).length >= 10, 'a drag must paint every cell it crosses')
    assert.ok(drawn.some((value) => value > 0 && value < 1), 'the brush leaves a soft edge')
    assert.ok(drawn.every((value) => value >= 0 && value <= 1))
    const drawnSample: AutoencoderSample = { id: 'drawing', label: 'Your drawing', family: '', clean: drawn, input: drawn, split: 'test' }
    await assertModelDisplay(page, drawEngine, drawnSample, 0, 2, 2, drawConfig.classes)
    assert.match(await page.$eval('#cnn-prediction-panel', (element) => element.textContent ?? ''), /Your drawing.*Confidence .* after 200 epochs/)
    const drawnPrediction = drawEngine.forward(drawn)
    assert.equal(await page.$eval('[data-testid="cnn-prediction"]', (element) => element.textContent),
      (drawConfig.classes ?? [])[drawnPrediction.probabilities.indexOf(Math.max(...drawnPrediction.probabilities))])
    // Eraser and keyboard painting.
    await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Drawing tools"] button')].find((b) => b.textContent === 'Erase')?.click())
    const eraseAt = cellPoint(1, 3)
    await page.mouse.click(eraseAt.x, eraseAt.y)
    assert.equal((await readPad())[1 * 8 + 3], 0)
    await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Drawing tools"] button')].find((b) => b.textContent === 'Clear')?.click())
    assert.ok((await readPad()).every((value) => value === 0))
    await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Drawing tools"] button')].find((b) => b.textContent === 'Draw')?.click())
    await page.focus('[data-cell="9"]')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Space')
    const keyed = await readPad()
    assert.equal(keyed[10], 1)
    assert.equal(keyed[9], 0.6)
    assert.equal(keyed[11], 0.6)
    assert.equal(keyed[2], 0.6)
    assert.equal(keyed[18], 0.6)
    // Copy image loads the selected (clean) dataset image into the canvas for editing.
    await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Drawing tools"] button')].find((b) => b.getAttribute('aria-label') === 'Copy dataset image to canvas')?.click())
    assert.deepEqual(await readPad(), drawConfig.test[0].clean)
    await page.locator('[aria-label="Image source"] button[aria-pressed="false"]').click()
    await page.waitForSelector('[data-testid="cnn-input"]')

    for (const boundary of [
      { seed: 0, noise: 0, filters: 1, learningRate: 0.01 },
      { seed: 4294967295, noise: 0.3, filters: 6, learningRate: 1 },
    ]) {
      const query = `?seed=${boundary.seed}&noise=${boundary.noise * 100}&filters=${boundary.filters}&lr=${boundary.learningRate}`
      await page.goto(`${origin}${route}${query}`, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction((expected) =>
        document.querySelector<HTMLInputElement>('#cnn-noise')?.value === String(expected.noise * 100) &&
        document.querySelector<HTMLInputElement>('#cnn-filters')?.value === String(expected.filters) &&
        document.querySelector<HTMLSelectElement>('#cnn-rate')?.value === String(expected.learningRate),
      {}, boundary)
      const boundaryConfig = createConfig(boundary.seed, boundary.noise, boundary.filters, boundary.learningRate)
      const boundaryEngine = new CNNEngine(boundaryConfig)
      await assertModelDisplay(page, boundaryEngine, boundaryConfig.test[0])
      await page.locator('button[aria-label="Step one epoch"]').click()
      boundaryEngine.step()
      await assertModelDisplay(page, boundaryEngine, boundaryConfig.test[0])
    }
    await page.goto(`${origin}${route}?filters=99&noise=-10&lr=invalid&seed=4294967299`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#cnn-noise')?.value === '0' &&
      document.querySelector<HTMLInputElement>('#cnn-filters')?.value === '6' &&
      document.querySelector<HTMLSelectElement>('#cnn-rate')?.value === '0.1' &&
      document.querySelector('#cnn-data-panel')?.textContent?.includes('Seed: 4294967295'))

    for (const [width, height] of [[1440, 900], [1366, 768], [1280, 720], [568, 320], [320, 568]]) {
      await assertNoOuterScroll(page, width, height)
    }
    for (const name of ['data', 'convolution', 'prediction']) {
      await page.locator(`nav[aria-label="Playground sections"] button[aria-controls="cnn-${name}-panel"]`).click()
      await page.evaluate((id) => {
        const panel = document.getElementById(`cnn-${id}-panel`)
        if (panel) panel.scrollTop = panel.scrollHeight
      }, name)
      await page.waitForFunction((id) => {
        const panel = document.querySelector<HTMLElement>(`#cnn-${id}-panel`)
        return !!panel && panel.scrollTop > 0 && panel.scrollHeight - panel.clientHeight - panel.scrollTop <= 1
      }, {}, name)
      const bounds = await page.evaluate((id) => {
        const panel = document.querySelector<HTMLElement>(`#cnn-${id}-panel`)
        const footer = panel?.lastElementChild
        const related = document.querySelector('[aria-label="Toggle related algorithms"]')
        if (!footer || !related) throw new Error('Missing panel content or related algorithms')
        return { footerBottom: footer.getBoundingClientRect().bottom, relatedTop: related.getBoundingClientRect().top }
      }, name)
      assert.ok(bounds.footerBottom <= bounds.relatedTop + 1, `${name} content must remain reachable above the related panel`)
    }
    await assertNoOuterScroll(page, 390, 844)
    await page.locator('nav[aria-label="Playground sections"] button[aria-controls="cnn-data-panel"]').click()
    await page.select('#cnn-rate', '0.1')
    await page.waitForFunction(() => !new URLSearchParams(location.search).has('lr'))
    assert.equal(await page.$eval('#cnn-data-panel', (element) => getComputedStyle(element).display), 'block')
    assert.deepEqual(errors, [], 'No browser runtime errors')

    const failurePage = await browser.newPage()
    try {
      await failurePage.evaluateOnNewDocument(`
        localStorage.setItem('learn-algo:onboarding:v2', JSON.stringify({ '/ml/cnn-playground': 'dismissed' }))
        window.addEventListener('beforeinstallprompt', function (event) { event.stopImmediatePropagation() }, true)
        Object.defineProperty(window, 'Worker', {
          configurable: true,
          value: function () { throw new Error('Simulated worker failure') }
        })
      `)
      await failurePage.setRequestInterception(true)
      failurePage.on('request', (request) => {
        if (request.url().startsWith(`${origin}/`) || request.url().startsWith('data:')) void request.continue()
        else void request.abort()
      })
      await failurePage.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' })
      await failurePage.waitForSelector('button[aria-label="Step one epoch"]', { visible: true })
      await failurePage.locator('button[aria-label="Step one epoch"]').click()
      await failurePage.waitForFunction(() => Array.from(document.querySelectorAll('[role="alert"]'))
        .some((element) => element.textContent?.includes('Simulated worker failure')))
      await waitForEpoch(failurePage, 0)
    } finally {
      await failurePage.close()
    }
    console.log('CNN catalog, actual convolution and pooling, training, sharing and layout checks passed.')
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error('CNN browser checks failed:', error)
  process.exitCode = 1
})
