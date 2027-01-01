/**
 * Run against a local server with npm run test:autoencoder-browser.
 * AUTOENCODER_TEST_URL defaults to http://127.0.0.1:3000.
 */
import assert from 'node:assert/strict'
import puppeteer, { type Page } from 'puppeteer'
import { createAutoencoderDataset, type AutoencoderSample } from '../data/autoencoderDataset'
import { AutoencoderEngine, type AutoencoderConfig } from '../engines/AutoencoderEngine'

const origin = new URL(process.env.AUTOENCODER_TEST_URL ?? 'http://127.0.0.1:3000').origin
const route = '/ml/autoencoder-playground'

function createConfig(seed = 12345, noise = 0.1, latentSize = 4, learningRate = 1): AutoencoderConfig {
  const dataset = createAutoencoderDataset(seed, noise)
  return { ...dataset, latentSize, learningRate, seed, batchSize: 8, maxEpochs: 500 }
}

async function waitForEpoch(page: Page, epoch: number) {
  await page.waitForFunction(
    (value) => Number(document.querySelector('[data-testid="autoencoder-epoch"]')?.textContent) === value,
    { timeout: 30000 },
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
  await page.waitForFunction((target, next) => document.querySelector<HTMLInputElement>(target)?.value === String(next), {}, selector, value)
}

async function assertPixels(page: Page, testId: string, values: number[]) {
  const actual = await page.$$eval(`[data-testid="${testId}"] span`, (elements) =>
    elements.map((element) => getComputedStyle(element).backgroundColor))
  const expected = values.map((value) => {
    const shade = Math.round(value * 255)
    return `rgb(${shade}, ${shade}, ${shade})`
  })
  assert.deepEqual(actual, expected, `${testId} must show actual pixel values`)
}

async function assertModelDisplay(page: Page, engine: AutoencoderEngine, sample: AutoencoderSample, edited?: number[]) {
  const state = engine.getState()
  await waitForEpoch(page, state.epoch)
  const chart = await page.$eval('[data-tour="playground-insights"] svg', (element) => element.getAttribute('aria-label'))
  assert.equal(chart, `Training MSE ${state.trainLoss.toFixed(4)}, test MSE ${state.testLoss.toFixed(4)} at epoch ${state.epoch}`)
  const code = edited ?? engine.encode(sample.input)
  const reconstruction = engine.decode(code)
  const loss = reconstruction.reduce((sum, value, index) => sum + (value - sample.clean[index]) ** 2, 0) / 64
  assert.equal(await page.$eval('[data-testid="autoencoder-sample-loss"]', (element) => element.textContent), loss.toFixed(4))
  await assertPixels(page, 'autoencoder-clean', sample.clean)
  await assertPixels(page, 'autoencoder-input', sample.input)
  await assertPixels(page, 'autoencoder-reconstruction', reconstruction)
  const selected = await page.$eval(`circle[data-sample-id="${sample.id}"]`, (element) => ({
    x: Number(element.getAttribute('cx')),
    y: Number(element.getAttribute('cy')),
  }))
  const encoded = engine.encode(sample.input)
  assert.ok(Math.abs(selected.x - (20 + (encoded[0] + 1) * 100)) < 1e-8)
  assert.ok(Math.abs(selected.y - (140 - (encoded[1] + 1) * 60)) < 1e-8)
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

async function assertHistoryState(page: Page, config: AutoencoderConfig) {
  const epoch = await page.$eval('[data-testid="autoencoder-epoch"]', (element) => Number(element.textContent))
  assert.ok(epoch === 0 || epoch === 1, 'History should restore either the page state or an untrained model')
  const engine = new AutoencoderEngine(config)
  if (epoch === 1) engine.step()
  await assertModelDisplay(page, engine, config.test[0])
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
        '/ml/autoencoder-playground': 'dismissed',
      }))
      window.addEventListener('beforeinstallprompt', (event) => event.stopImmediatePropagation(), true)
    })
    await page.setRequestInterception(true)
    page.on('request', (request) => {
      if (request.url().startsWith(`${origin}/`) || request.url().startsWith('data:')) void request.continue()
      else void request.abort()
    })

    await page.goto(`${origin}/ml`, { waitUntil: 'networkidle2', timeout: 90000 })
    await page.waitForFunction(() => Array.from(document.querySelectorAll('a[href="#"]'))
      .some((link) => link.textContent?.includes('LSTM Playground') && link.textContent?.includes('Soon') &&
        link.getAttribute('aria-disabled') === 'true' && link.getAttribute('tabindex') === '-1'))
    await page.waitForFunction(() => Array.from(document.querySelectorAll('a[href="#"]'))
      .some((link) => link.textContent?.includes('Autoencoder Playground') && link.textContent?.includes('Soon') &&
        !link.textContent?.includes('New') &&
        link.getAttribute('aria-disabled') === 'true' && link.getAttribute('tabindex') === '-1'))
    assert.ok(await page.$('a[href="/ml/neural-network-playground"]'))
    await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('button[aria-label="Step one epoch"]', { visible: true, timeout: 90000 })
    assert.match(await page.title(), /Autoencoder Playground/)
    assert.equal(await page.$eval('link[rel="canonical"]', (element) => element.getAttribute('href')), 'https://www.learn-algo.com/ml/autoencoder-playground')

    const config = createConfig()
    const engine = new AutoencoderEngine(config)
    const sample = config.test[0]
    const imageSize = await page.$eval('[data-testid="autoencoder-clean"]', (element) => {
      const image = element.getBoundingClientRect()
      const pixel = element.querySelector('span')?.getBoundingClientRect()
      return { width: image.width, height: image.height, pixelWidth: pixel?.width ?? 0, pixelHeight: pixel?.height ?? 0 }
    })
    assert.ok(imageSize.width > 0 && Math.abs(imageSize.width - imageSize.height) < 1)
    assert.ok(imageSize.pixelWidth > 0 && imageSize.pixelHeight > 0, 'Image pixels must remain visible')
    await assertModelDisplay(page, engine, sample)
    await page.evaluate(() => {
      const step = document.querySelector<HTMLButtonElement>('button[aria-label="Step one epoch"]')
      if (!step) throw new Error('Missing step button')
      step.click()
      step.click()
    })
    engine.step()
    await assertModelDisplay(page, engine, sample)
    const wasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
    await page.locator('button[aria-label="Toggle theme"]').click()
    await page.waitForFunction((previous) => document.documentElement.classList.contains('dark') !== previous, {}, wasDark)
    await assertModelDisplay(page, engine, sample)

    const edited = engine.encode(sample.input)
    edited[0] = 0.5
    await setRange(page, '#autoencoder-code-0', 0.5)
    await assertModelDisplay(page, engine, sample, edited)
    await page.focus('#autoencoder-code-0')
    await page.keyboard.press('ArrowRight')
    edited[0] = Number(await page.$eval('#autoencoder-code-0', (element) => (element as HTMLInputElement).value))
    assert.ok(edited[0] > 0.5, 'The bottleneck slider must respond to the keyboard')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'autoencoder-code-0')
    await assertModelDisplay(page, engine, sample, edited)
    assert.ok(await page.$eval('#autoencoder-output-panel', (element) => element.textContent?.includes('Edited code')))
    await page.locator('button::-p-text(Use encoded values)').click()
    await assertModelDisplay(page, engine, sample)

    await page.select('#autoencoder-sample', config.train[0].id)
    await assertModelDisplay(page, engine, config.train[0])
    await page.focus('#autoencoder-noise')
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => new URLSearchParams(location.search).get('noise') === '15')
    await waitForEpoch(page, 0)
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'autoencoder-noise')
    const noisyConfig = createConfig(12345, 0.15)
    const noisySample = [...noisyConfig.train, ...noisyConfig.test].find((item) => item.id === config.train[0].id)
    assert.ok(noisySample)
    await assertModelDisplay(page, new AutoencoderEngine(noisyConfig), noisySample)

    await page.focus('#autoencoder-units')
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => new URLSearchParams(location.search).get('code') === '5')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'autoencoder-units')
    assert.equal(await page.$$eval('input[aria-label^="Code "]', (elements) => elements.length), 5)
    await page.focus('#autoencoder-rate')
    await page.select('#autoencoder-rate', '0.5')
    await page.waitForFunction(() => new URLSearchParams(location.search).get('lr') === '0.5')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'autoencoder-rate')
    await page.evaluate(() => {
      const button = Array.from(document.querySelectorAll('button')).find((item) => item.textContent?.trim() === 'Regenerate data')
      if (!button) throw new Error('Missing regenerate button')
      button.click()
    })
    await page.waitForFunction(() => new URLSearchParams(location.search).get('seed') === '12346')
    await setRange(page, '#autoencoder-code-0', 0.75)
    // Stub the clipboard inside the page without touching the host clipboard.
    await page.evaluate(`Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: function (text) { document.documentElement.dataset.copiedUrl = text; return Promise.resolve() } }
    })`)
    await page.locator('button[aria-label="Copy share link"]').click()
    await page.waitForFunction(() => document.querySelector('button[aria-label="Copy share link"]')?.getAttribute('title') === 'Link copied!')
    const copied = await page.evaluate(() => document.documentElement.dataset.copiedUrl)
    assert.ok(copied)
    assert.equal(copied, page.url(), 'Share must copy the current settings')
    assert.deepEqual([...new URL(copied).searchParams.keys()].sort((a, b) => a.localeCompare(b)), ['code', 'lr', 'noise', 'seed'])
    await page.evaluate(`Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: function () { return Promise.reject(new Error('Simulated clipboard failure')) } }
    })`)
    await page.locator('button[aria-label="Copy share link"]').click()
    await page.waitForFunction(() => Array.from(document.querySelectorAll('[role="alert"]'))
      .some((element) => element.textContent?.includes('Could not copy the link')))
    await page.reload({ waitUntil: 'networkidle2' })
    await page.waitForSelector('#autoencoder-rate')
    assert.equal(await page.$eval('#autoencoder-noise', (element) => (element as HTMLInputElement).value), '15')
    assert.equal(await page.$eval('#autoencoder-units', (element) => (element as HTMLInputElement).value), '5')
    assert.equal(await page.$eval('#autoencoder-rate', (element) => (element as HTMLSelectElement).value), '0.5')
    await waitForEpoch(page, 0)
    const restoredConfig = createConfig(12346, 0.15, 5, 0.5)
    await assertModelDisplay(page, new AutoencoderEngine(restoredConfig), restoredConfig.test[0])
    assert.equal(await page.$eval('button::-p-text(Use encoded values)', (element) => (element as HTMLButtonElement).disabled), true)

    await page.locator('button[aria-label="Play"]').click()
    await page.waitForFunction(() => Number(document.querySelector('[data-testid="autoencoder-epoch"]')?.textContent) >= 2, { timeout: 30000 })
    for (const selector of ['#autoencoder-noise', '#autoencoder-units', '#autoencoder-rate', '#autoencoder-code-0']) {
      assert.equal(await page.$eval(selector, (element) => (element as HTMLInputElement | HTMLSelectElement).disabled), true)
    }
    assert.equal(await page.$eval('#autoencoder-sample', (element) => (element as HTMLSelectElement).disabled), false)
    await page.select('#autoencoder-sample', restoredConfig.test[1].id)
    await page.locator('button[aria-label="Pause training"]').click()
    const pausedAt = await page.$eval('[data-testid="autoencoder-epoch"]', (element) => Number(element.textContent))
    await new Promise((resolve) => setTimeout(resolve, 400))
    await waitForEpoch(page, pausedAt)
    assert.equal(await page.$eval('#autoencoder-noise', (element) => (element as HTMLInputElement).disabled), false)
    const pausedModel = new AutoencoderEngine(restoredConfig)
    for (let epoch = 0; epoch < pausedAt; epoch++) pausedModel.step()
    await assertModelDisplay(page, pausedModel, restoredConfig.test[1])
    await page.locator('button[aria-label="Play"]').click()
    await page.waitForFunction((epoch) => Number(document.querySelector('[data-testid="autoencoder-epoch"]')?.textContent) > epoch, { timeout: 30000 }, pausedAt)
    await page.locator('button[aria-label="Pause training"]').click()
    await page.locator('button[aria-label="Run to epoch limit"]').click()
    await page.waitForSelector('button[aria-label="Pause training"]')
    await page.locator('button[aria-label="Reset autoencoder"]').click()
    await waitForEpoch(page, 0)
    await new Promise((resolve) => setTimeout(resolve, 400))
    await waitForEpoch(page, 0)
    await page.locator('button[aria-label="Reset autoencoder"]').click()
    await waitForEpoch(page, 0)
    await page.locator('button[aria-label="Run to epoch limit"]').click()
    await page.waitForFunction(() => Number(document.querySelector('[data-testid="autoencoder-epoch"]')?.textContent) === 500, { timeout: 90000 })
    await page.waitForFunction(() => document.querySelector('[data-tour="playground-controls"] output')?.textContent === 'Epoch limit reached')
    await page.locator('button[aria-label="Reset autoencoder"]').click()
    await waitForEpoch(page, 0)

    await page.locator('button[aria-label="How It Works"]').click()
    await page.waitForFunction(() => document.body.textContent?.includes('Denoising and training'))
    await page.evaluate(() => {
      const theory = document.querySelector<HTMLElement>('[aria-label="Theory content"]')
      if (theory) theory.scrollTop += 200
    })
    await page.waitForFunction(() => (document.querySelector('[aria-label="Theory content"]')?.scrollTop ?? 0) > 0)
    await page.keyboard.press('Escape')
    await page.waitForSelector('[role="dialog"][aria-label="Understanding Autoencoders"]', { hidden: true })
    await page.locator('button[aria-label="Toggle related algorithms"]').click()
    await page.waitForSelector('a[href="/ml/neural-network-playground"]')
    await page.locator('button[aria-label="Toggle related algorithms"]').click()

    for (const boundary of [
      { seed: 0, noise: 0, latentSize: 2, learningRate: 0.1 },
      { seed: 4294967295, noise: 0.3, latentSize: 6, learningRate: 1 },
    ]) {
      const query = `?seed=${boundary.seed}&noise=${boundary.noise * 100}&code=${boundary.latentSize}&lr=${boundary.learningRate}`
      await page.goto(`${origin}${route}${query}`, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction((expected) =>
        document.querySelector<HTMLInputElement>('#autoencoder-noise')?.value === String(expected.noise * 100) &&
        document.querySelector<HTMLInputElement>('#autoencoder-units')?.value === String(expected.latentSize) &&
        document.querySelector<HTMLSelectElement>('#autoencoder-rate')?.value === String(expected.learningRate),
      {}, boundary)
      const boundaryConfig = createConfig(boundary.seed, boundary.noise, boundary.latentSize, boundary.learningRate)
      const boundaryEngine = new AutoencoderEngine(boundaryConfig)
      await assertModelDisplay(page, boundaryEngine, boundaryConfig.test[0])
      await page.locator('button[aria-label="Step one epoch"]').click()
      boundaryEngine.step()
      await assertModelDisplay(page, boundaryEngine, boundaryConfig.test[0])
    }
    await page.goBack({ waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#autoencoder-noise')?.value === '0' &&
      document.querySelector<HTMLInputElement>('#autoencoder-units')?.value === '2')
    await assertHistoryState(page, createConfig(0, 0, 2, 0.1))
    await page.goForward({ waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#autoencoder-noise')?.value === '30' &&
      document.querySelector<HTMLInputElement>('#autoencoder-units')?.value === '6')
    await assertHistoryState(page, createConfig(4294967295, 0.3, 6, 1))
    await page.goto(`${origin}${route}?code=99&noise=-10&lr=invalid&seed=4294967299`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#autoencoder-noise')?.value === '0' &&
      document.querySelector<HTMLInputElement>('#autoencoder-units')?.value === '6' &&
      document.querySelector<HTMLSelectElement>('#autoencoder-rate')?.value === '1' &&
      document.querySelector('#autoencoder-data-panel')?.textContent?.includes('Seed: 4294967295'))

    for (const [width, height] of [[1440, 900], [1366, 768], [1280, 720], [568, 320], [320, 568]]) {
      await assertNoOuterScroll(page, width, height)
    }
    for (const name of ['data', 'code', 'output']) {
      await page.locator(`nav[aria-label="Playground sections"] button[aria-controls="autoencoder-${name}-panel"]`).click()
      await page.evaluate((id) => {
        const panel = document.getElementById(`autoencoder-${id}-panel`)
        if (panel) panel.scrollTop = panel.scrollHeight
      }, name)
      await page.waitForFunction((id) => {
        const panel = document.querySelector<HTMLElement>(`#autoencoder-${id}-panel`)
        return !!panel && panel.scrollTop > 0 && panel.scrollHeight - panel.clientHeight - panel.scrollTop <= 1
      }, {}, name)
      const bounds = await page.evaluate((id) => {
        const panel = document.querySelector<HTMLElement>(`#autoencoder-${id}-panel`)
        const footer = panel?.lastElementChild
        const related = document.querySelector('[aria-label="Toggle related algorithms"]')
        if (!footer || !related) throw new Error('Missing panel content or related algorithms')
        return { footerBottom: footer.getBoundingClientRect().bottom, relatedTop: related.getBoundingClientRect().top }
      }, name)
      assert.ok(bounds.footerBottom <= bounds.relatedTop + 1, `${name} content must remain reachable above the related panel`)
    }
    await assertNoOuterScroll(page, 390, 844)
    await page.locator('nav[aria-label="Playground sections"] button[aria-controls="autoencoder-data-panel"]').click()
    await page.select('#autoencoder-rate', '1')
    await page.waitForFunction(() => !new URLSearchParams(location.search).has('lr'))
    assert.equal(await page.$eval('#autoencoder-data-panel', (element) => getComputedStyle(element).display), 'block')
    await page.locator('nav[aria-label="Playground sections"] button[aria-controls="autoencoder-output-panel"]').click()
    assert.equal(await page.$eval('#autoencoder-output-panel', (element) => getComputedStyle(element).display), 'block')
    assert.deepEqual(errors, [], 'No browser runtime errors')

    const failurePage = await browser.newPage()
    try {
      await failurePage.evaluateOnNewDocument(`
        localStorage.setItem('learn-algo:onboarding:v2', JSON.stringify({ '/ml/autoencoder-playground': 'dismissed' }))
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
    console.log('Autoencoder catalog, real model pixels, training, latent editing, sharing and layout checks passed.')
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error('Autoencoder browser checks failed:', error)
  process.exitCode = 1
})
