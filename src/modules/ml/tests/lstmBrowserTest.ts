/**
 * Run against a local server with npm run test:lstm-browser.
 * LSTM_TEST_URL defaults to http://127.0.0.1:3000.
 */
import assert from 'node:assert/strict'
import puppeteer, { type Page } from 'puppeteer'
import { createTextCorpus, encodeSentence, encodeText } from '../data/lstmTextDataset'
import { TextSequenceEngine, type TextSequenceConfig } from '../engines/TextSequenceEngine'

const origin = new URL(process.env.LSTM_TEST_URL ?? 'http://127.0.0.1:3000').origin
const route = '/ml/lstm-playground'

/** Name for a predicted token index: special tokens get a readable label. */
function describeToken(index: number, vocabulary: string[]): string {
  if (index === 1) return 'End of sentence'
  if (index === 2) return 'Unknown word'
  return vocabulary[index]
}

function createConfig(): TextSequenceConfig {
  const corpus = createTextCorpus(12345)
  return {
    model: 'lstm',
    vocabulary: corpus.vocabulary,
    train: corpus.train.map((sentence) => encodeSentence(sentence, corpus.vocabulary)),
    test: corpus.test.map((sentence) => encodeSentence(sentence, corpus.vocabulary)),
    hiddenSize: 8,
    learningRate: 0.25,
    seed: 12345,
    batchSize: 8,
    maxEpochs: 200,
  }
}

async function waitForEpoch(page: Page, epoch: number) {
  await page.waitForFunction(
    (value) => Number(document.querySelector('[data-testid="lstm-epoch"]')?.textContent) === value,
    { timeout: 30000 },
    epoch
  )
}

async function assertModelDisplay(page: Page, engine: TextSequenceEngine) {
  const state = engine.getState()
  await waitForEpoch(page, state.epoch)
  const label = await page.$eval('[data-tour="playground-insights"] svg', (element) => element.getAttribute('aria-label'))
  assert.equal(label, `LSTM training loss ${state.trainLoss.toFixed(3)}, test loss ${state.testLoss.toFixed(3)} at epoch ${state.epoch}`)
  const tokens = [0, ...encodeText('the cat sat on the', createConfig().vocabulary)]
  const frame = engine.forward(tokens).at(-1)
  assert.ok(frame)
  for (const [labelText, value] of [
    ['Forget gate value', frame.forget[0]],
    ['Input gate value', frame.input[0]],
    ['Candidate value', frame.candidate[0]],
    ['Output gate value', frame.outputGate[0]],
  ] as const) {
    const actual = await page.$eval(`meter[aria-label="${labelText}"]`, (element) => Number((element as HTMLMeterElement).value.toFixed(3)))
    assert.equal(actual, Number(value.toFixed(3)), `${labelText} should match the model`)
  }
  const top = frame.probabilities
    .map((probability, index) => ({ probability, index }))
    .filter((entry) => entry.index !== 0)
    .sort((a, b) => b.probability - a.probability)[0]
  const word = describeToken(top.index, createConfig().vocabulary)
  const displayed = await page.$eval('ol[aria-label="Top next-token predictions"] li', (element) => element.textContent?.trim())
  assert.equal(displayed, `${word}${(top.probability * 100).toFixed(1)}%`)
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
        '/ml/lstm-playground': 'dismissed',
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
        !link.textContent?.includes('New') &&
        link.getAttribute('aria-disabled') === 'true' && link.getAttribute('tabindex') === '-1'))
    await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('button[aria-label="Step one epoch"]', { visible: true, timeout: 90000 })
    await page.waitForFunction(() => document.querySelector('#lstm-prompt') instanceof HTMLTextAreaElement)
    assert.match(await page.title(), /LSTM Playground/)
    assert.equal(await page.$eval('link[rel="canonical"]', (element) => element.getAttribute('href')), 'https://www.learn-algo.com/ml/lstm-playground')

    const model = new TextSequenceEngine(createConfig())
    await assertModelDisplay(page, model)
    await page.locator('button[aria-label="Step one epoch"]').click()
    model.step()
    await assertModelDisplay(page, model)

    await page.select('#lstm-example', 'test:0')
    const target = createTextCorpus(12345).test[0].split(' ').at(-1)
    await page.waitForFunction((word) =>
      document.querySelector('#lstm-prediction-panel')?.textContent?.includes(`Observed next word: ${word} (held-out example)`),
    {}, target)
    await page.locator('#lstm-prompt').fill('the cat sat on the')
    await page.locator('button[aria-label="Token 2: cat"]').click()
    assert.equal(await page.$eval('button[aria-label="Token 2: cat"]', (button) => button.getAttribute('aria-pressed')), 'true')
    await page.locator('#lstm-prompt').fill('the unicorn')
    await page.waitForFunction(() => document.querySelector('#lstm-text-panel')?.textContent?.includes('Unknown words use <unk>: unicorn'))
    assert.equal(await page.$eval('button[aria-label="Token 2: unicorn"]', (button) => button.textContent), '<unk>')
    assert.ok(await page.$eval('#lstm-prompt', (element) => Boolean(element.closest('[data-clarity-mask="true"]'))))
    assert.ok(await page.$eval('[aria-label="Token timeline"]', (element) => Boolean(element.closest('[data-clarity-mask="true"]'))))
    assert.ok(!(await page.url()).includes('unicorn'), 'Prompt text must not be added to the shared URL')

    await page.locator('#lstm-prompt').fill('the cat sat on the')
    await page.locator('#lstm-text-panel input[type="checkbox"]').click()
    await waitForEpoch(page, 0)
    assert.equal(await page.$eval('#lstm-prompt', (element) => (element as HTMLTextAreaElement).value), 'the cat sat on the')
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('type')), 'checkbox', 'Changing comparison should preserve focus')
    await page.waitForFunction(() => new URLSearchParams(location.search).get('compare') === '1')
    await page.locator('button[aria-label="Step one epoch"]').click()
    await waitForEpoch(page, 1)
    const lstm = new TextSequenceEngine(createConfig())
    const rnn = new TextSequenceEngine({ ...createConfig(), model: 'rnn' })
    lstm.step()
    rnn.step()
    await assertModelDisplay(page, lstm)
    assert.ok(await page.$eval('#lstm-prediction-panel', (element, expected) =>
      element.textContent?.includes(`RNN test loss: ${expected}`), rnn.getState().testLoss.toFixed(3)))
    assert.ok(await page.$eval('#lstm-prediction-panel', (element, expected) =>
      element.textContent?.includes(`LSTM trainable parameters: ${expected}`), lstm.parameterCount()))
    assert.ok(await page.$eval('#lstm-prediction-panel', (element, expected) =>
      element.textContent?.includes(`parameters: ${expected}`), rnn.parameterCount()))

    await page.focus('#lstm-units')
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => new URLSearchParams(location.search).get('units') === '10')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'lstm-units', 'Changing hidden units should preserve focus')
    assert.equal(await page.$eval('#lstm-prompt', (element) => (element as HTMLTextAreaElement).value), 'the cat sat on the')
    await page.evaluate(() => {
      const button = Array.from(document.querySelectorAll('button')).find((item) => item.textContent?.trim() === 'Reshuffle data')
      if (!button) throw new Error('Missing reshuffle button')
      button.click()
    })
    await page.waitForFunction(() => new URLSearchParams(location.search).get('seed') === '12346')
    await page.focus('#lstm-rate')
    await page.select('#lstm-rate', '0.3')
    await page.waitForFunction(() => new URLSearchParams(location.search).get('lr') === '0.3')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'lstm-rate', 'Changing the rate should preserve focus')
    await page.reload({ waitUntil: 'networkidle2' })
    await page.waitForSelector('#lstm-rate')
    assert.equal(await page.$eval('#lstm-rate', (element) => (element as HTMLSelectElement).value), '0.3')
    assert.equal(await page.$eval('#lstm-units', (element) => (element as HTMLInputElement).value), '10')
    assert.ok(await page.$eval('#lstm-text-panel', (element) => element.textContent?.includes('Seed: 12346')))
    assert.equal(await page.$eval('#lstm-text-panel input[type="checkbox"]', (element) => (element as HTMLInputElement).checked), true)
    await page.locator('button[aria-label="Play"]').click()
    await page.waitForFunction(() => Number(document.querySelector('[data-testid="lstm-epoch"]')?.textContent) >= 2, { timeout: 30000 })
    await page.locator('button[aria-label="Pause training"]').click()
    const pausedAt = await page.$eval('[data-testid="lstm-epoch"]', (element) => Number(element.textContent))
    await new Promise((resolve) => setTimeout(resolve, 400))
    await waitForEpoch(page, pausedAt)
    await page.locator('button[aria-label="Reset models"]').click()
    await waitForEpoch(page, 0)
    await page.locator('button[aria-label="Run to epoch limit"]').click()
    await page.waitForFunction(
      () => Number(document.querySelector('[data-testid="lstm-epoch"]')?.textContent) === 200,
      { timeout: 90000 }
    )
    await page.waitForFunction(() => document.querySelector('[data-tour="playground-controls"] output')?.textContent === 'Epoch limit reached')
    await page.locator('button[aria-label="Reset models"]').click()
    await waitForEpoch(page, 0)

    await page.locator('button[aria-label="How It Works"]').click()
    await page.waitForFunction(() => document.body.textContent?.includes('How the gates work'))
    await page.evaluate(() => {
      const theory = document.querySelector<HTMLElement>('[aria-label="Theory content"]')
      if (theory) theory.scrollTop += 200
    })
    await page.waitForFunction(() => (document.querySelector('[aria-label="Theory content"]')?.scrollTop ?? 0) > 0)
    await page.keyboard.press('Escape')
    await page.waitForSelector('[role="dialog"][aria-label="Understanding LSTMs"]', { hidden: true })
    await page.locator('button[aria-label="Toggle related algorithms"]').click()
    await page.waitForSelector('a[href="/ml/neural-network-playground"]')
    await page.locator('button[aria-label="Toggle related algorithms"]').click()

    for (const [width, height] of [[1440, 900], [1366, 768], [1280, 720], [320, 568], [390, 844]]) {
      await assertNoOuterScroll(page, width, height)
    }
    await page.locator('nav[aria-label="Playground sections"] button[aria-controls="lstm-text-panel"]').click()
    assert.equal(await page.$eval('#lstm-text-panel', (element) => getComputedStyle(element).display), 'block')
    await page.select('#lstm-rate', '0.25')
    assert.equal(await page.$eval('#lstm-text-panel', (element) => getComputedStyle(element).display), 'block', 'Changing settings should keep the selected mobile panel')
    await page.locator('nav[aria-label="Playground sections"] button[aria-controls="lstm-prediction-panel"]').click()
    assert.equal(await page.$eval('#lstm-prediction-panel', (element) => getComputedStyle(element).display), 'block')
    assert.deepEqual(errors, [], 'No browser runtime errors')
    console.log('LSTM catalog, real model values, training, sharing, accessibility and layout checks passed.')
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error('LSTM browser checks failed:', error)
  process.exitCode = 1
})
