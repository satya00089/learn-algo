/**
 * Run against a running dev server with npm run test:neural-network-layout.
 * NN_LAYOUT_TEST_URL can override the default http://127.0.0.1:3000.
 */
import assert from 'node:assert/strict'
import puppeteer, { type Page } from 'puppeteer'

const origin = new URL(process.env.NN_LAYOUT_TEST_URL ?? 'http://127.0.0.1:3000').origin
const route = '/ml/neural-network-playground'

async function openPlayground(page: Page, width: number, height: number) {
  await page.setViewport({ width, height })
  await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#nn-network-panel')
}

async function measureLayout(page: Page) {
  return page.evaluate(() => {
    const sections = ['data', 'network', 'output'].map((name) => {
      const element = document.querySelector<HTMLElement>(`#nn-${name}-panel`)
      if (!element) throw new Error(`Missing ${name} panel`)
      return {
        name,
        visible: getComputedStyle(element).display !== 'none',
        height: element.clientHeight,
        scrollHeight: element.scrollHeight,
      }
    })
    const canvas = document.querySelector<HTMLCanvasElement>('#nn-output-panel canvas[role="img"]')
    if (!canvas) throw new Error('Missing output canvas')
    const rect = canvas.getBoundingClientRect()
    return {
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
      documentWidth: document.documentElement.scrollWidth,
      documentHeight: document.documentElement.scrollHeight,
      canvasWidth: rect.width,
      canvasHeight: rect.height,
      sections,
    }
  })
}

async function selectPanel(page: Page, name: 'data' | 'network' | 'output') {
  await page.locator(`nav[aria-label="Playground sections"] button[aria-controls="nn-${name}-panel"]`).click()
  await page.waitForFunction(
    (panel) => {
      const element = document.querySelector(`#nn-${panel}-panel`)
      return element ? getComputedStyle(element).display !== 'none' : false
    },
    {},
    name
  )
}

async function verifyControlStyles(page: Page) {
  await page.waitForFunction(() => {
    const element = document.querySelector<HTMLInputElement>('#nn-noise')
    if (!element) return false
    const expected = document.documentElement.classList.contains('dark') ? 'rgb(55, 65, 81)' : 'rgb(229, 231, 235)'
    return getComputedStyle(element).backgroundColor === expected
  })
  const styles = await page.evaluate(() => {
    const range = document.querySelector<HTMLInputElement>('#nn-noise')
    const checkbox = document.querySelector<HTMLInputElement>('#nn-data-panel input[type="checkbox"]')
    const select = document.querySelector<HTMLSelectElement>('select[aria-label="Activation"]')
    const number = document.querySelector<HTMLInputElement>('#nn-parameter')
    const disabledSelect = document.querySelector<HTMLSelectElement>('select[aria-label="Regularization rate"]')
    const scrollAreas = [
      document.querySelector<HTMLElement>('#nn-data-panel'),
      document.querySelector<HTMLElement>('#nn-network-panel'),
      document.querySelector<HTMLElement>('#nn-output-panel'),
      document.querySelector<HTMLElement>('[data-tour="playground-visualization"]'),
      document.querySelector<HTMLElement>('[data-tour="playground-controls"] .overflow-x-auto'),
    ]
    if (!range || !checkbox || !select || !number || !disabledSelect || scrollAreas.some((area) => !area)) {
      throw new Error('Missing controls')
    }
    return {
      dark: document.documentElement.classList.contains('dark'),
      rangeHeight: getComputedStyle(range).height,
      rangeBackground: getComputedStyle(range).backgroundColor,
      rangeValueText: range.getAttribute('aria-valuetext'),
      checkboxWidth: checkbox.getBoundingClientRect().width,
      checkboxHeight: checkbox.getBoundingClientRect().height,
      checkboxScheme: getComputedStyle(checkbox).colorScheme,
      selectScheme: getComputedStyle(select).colorScheme,
      selectCursor: getComputedStyle(select).cursor,
      numberScheme: getComputedStyle(number).colorScheme,
      disabledCursor: getComputedStyle(disabledSelect).cursor,
      scrollbars: scrollAreas.map((area) => area && ({
        width: getComputedStyle(area, '::-webkit-scrollbar').width,
        color: getComputedStyle(area).scrollbarColor,
      })),
    }
  })
  assert.equal(styles.rangeHeight, '8px', 'Range tracks should use the shared compact height')
  assert.equal(styles.rangeBackground, styles.dark ? 'rgb(55, 65, 81)' : 'rgb(229, 231, 235)', 'Range tracks should follow the theme')
  assert.equal(styles.rangeValueText, '10% noise')
  assert.equal(styles.checkboxWidth, 16, 'Checkboxes should have a consistent size')
  assert.equal(styles.checkboxHeight, 16, 'Checkboxes should have a consistent size')
  assert.equal(styles.checkboxScheme, styles.dark ? 'dark' : 'light')
  assert.equal(styles.selectScheme, styles.dark ? 'dark' : 'light')
  assert.equal(styles.selectCursor, 'pointer')
  assert.equal(styles.numberScheme, styles.dark ? 'dark' : 'light')
  assert.equal(styles.disabledCursor, 'not-allowed')
  for (const scrollbar of styles.scrollbars) {
    assert.equal(scrollbar?.width, '8px', 'Scrollbars should match other playgrounds')
    assert.equal(scrollbar?.color, styles.dark ? 'rgb(75, 85, 99) rgb(31, 41, 55)' : 'rgb(156, 163, 175) rgb(229, 231, 235)')
  }
}

async function main() {
  const browser = await puppeteer.launch({ headless: true })
  try {
    const page = await browser.newPage()
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem('learn-algo:onboarding:v2', JSON.stringify({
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

    for (const [width, height] of [[1440, 900], [1366, 768], [1280, 720]]) {
      await openPlayground(page, width, height)
      const layout = await measureLayout(page)
      assert.equal(layout.documentWidth, width, 'Desktop page should not scroll horizontally')
      assert.equal(layout.documentHeight, height, 'Desktop page should not scroll vertically')
      assert.ok(layout.sections.every((section) => section.visible), 'All desktop panels should be visible')
      assert.ok(layout.sections.every((section) => section.scrollHeight <= section.height + 1), 'Default desktop panels should fit')
      assert.ok(Math.abs(layout.canvasWidth - layout.canvasHeight) < 1, 'Output map should remain square')
      const alignment = await page.evaluate(() => {
        const line = document.querySelector<SVGLineElement>('g[aria-label*="input 1 to layer 1 neuron 1"] line:last-child')
        const neuron = document.querySelector<HTMLButtonElement>('button[aria-label="Inspect hidden layer 1 neuron 1"]')
        const matrix = line?.getScreenCTM()
        if (!line || !neuron || !matrix) throw new Error('Missing network connection')
        const end = new DOMPoint(Number(line.getAttribute('x2')), Number(line.getAttribute('y2'))).matrixTransform(matrix)
        const rect = neuron.getBoundingClientRect()
        return Math.hypot(end.x - (rect.left + rect.width / 2), end.y - (rect.top + rect.height / 2))
      })
      assert.ok(alignment < 1, 'Connections should align with neuron centers when resized')
      if (width === 1440) {
        await verifyControlStyles(page)
        const wasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
        await page.locator('button[aria-label="Toggle theme"]').click()
        await page.waitForFunction((previous) => document.documentElement.classList.contains('dark') !== previous, {}, wasDark)
        await verifyControlStyles(page)
        const themed = await measureLayout(page)
        assert.equal(themed.documentHeight, height, 'Theme changes should not introduce page scrolling')
        assert.ok(themed.sections.every((section) => section.scrollHeight <= section.height + 1), 'Panels should fit in either theme')
        const selectedTheme = wasDark ? 'light' : 'dark'
        await page.waitForFunction((theme) => localStorage.getItem('theme') === theme, {}, selectedTheme)
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.waitForFunction(
          (theme) => document.documentElement.classList.contains('dark') === (theme === 'dark'),
          {},
          selectedTheme
        )
        await verifyControlStyles(page)

        await page.emulateMediaFeatures([
          { name: 'prefers-color-scheme', value: 'dark' },
          { name: 'prefers-reduced-motion', value: 'reduce' },
        ])
        await page.evaluate(() => localStorage.removeItem('theme'))
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.waitForFunction(() => document.documentElement.classList.contains('dark'))
        await page.locator('button[aria-label="Toggle theme"]').click()
        await page.waitForFunction(() => localStorage.getItem('theme') === 'light')
        assert.equal(await page.evaluate(() => document.documentElement.classList.contains('theme-transition')), false, 'Reduced motion should skip theme transitions')
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.waitForFunction(() => !document.documentElement.classList.contains('dark') && localStorage.getItem('theme') === 'light')
        await page.emulateMediaFeatures([])
      }
    }

    await openPlayground(page, 1366, 768)
    await page.focus('select[aria-label="Activation"]')
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(() => document.querySelector<HTMLSelectElement>('select[aria-label="Activation"]')?.value === 'relu')
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Activation', 'Changing a select should preserve keyboard focus')
    assert.notEqual(await page.$eval('select[aria-label="Activation"]', (element) => getComputedStyle(element).boxShadow), 'none', 'Select focus should be visible')
    await page.select('select[aria-label="Activation"]', 'tanh')
    await page.waitForFunction(() => document.querySelector('#nn-network-panel')?.textContent?.includes('Activation: tanh'))
    const initialLossLabel = await page.$eval('[data-tour="playground-insights"] svg', (element) => element.getAttribute('aria-label'))
    await page.focus('#nn-parameter')
    const selectAllModifier = process.platform === 'darwin' ? 'Meta' : 'Control'
    await page.keyboard.down(selectAllModifier)
    await page.keyboard.press('A')
    await page.keyboard.up(selectAllModifier)
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('#nn-parameter')?.getAttribute('aria-invalid') === 'true')
    assert.equal(await page.$eval('#nn-parameter', (element) => element.getAttribute('aria-invalid')), 'true')
    assert.equal(await page.$eval('#nn-parameter', (element) => element.getAttribute('aria-describedby')), 'nn-parameter-error')
    await page.locator('#nn-parameter').fill('0.25')
    await page.keyboard.press('Enter')
    await page.waitForFunction((previous) => document.querySelector('[data-tour="playground-insights"] svg')?.getAttribute('aria-label') !== previous, {}, initialLossLabel)
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'nn-parameter', 'Applying a number should preserve keyboard focus')
    assert.notEqual(await page.$eval('#nn-parameter', (element) => getComputedStyle(element).boxShadow), 'none', 'Number-field focus should be visible')
    assert.equal(await page.$eval('#nn-parameter', (element) => element.getAttribute('aria-invalid')), null)
    await page.locator('button[aria-label="Reset network"]').click()
    const featureInputs = await page.$$('#nn-data-panel input[type="checkbox"]')
    await featureInputs[2].focus()
    await page.keyboard.press('Space')
    assert.equal(await page.evaluate(() => document.activeElement?.closest('label')?.textContent?.trim()), 'x₁²', 'Feature toggles should preserve keyboard focus')
    assert.notEqual(await page.evaluate(() => document.activeElement ? getComputedStyle(document.activeElement).boxShadow : 'none'), 'none', 'Checkbox focus should be visible')
    await page.waitForFunction(() => document.querySelectorAll('#nn-data-panel input[type="checkbox"]:checked').length === 3)
    await page.locator('button[aria-label="Reset network"]').click()
    await page.locator('button[aria-label="Play"]').click()
    await page.waitForFunction(() => Number(document.querySelector('[data-tour="playground-controls"] strong')?.textContent) > 0)
    assert.equal(await page.$eval('#nn-parameter', (element) => (element as HTMLInputElement).disabled), true)
    await page.locator('button[aria-label="Pause training"]').click()
    const pausedValue = await page.$eval('#nn-parameter', (element) => (element as HTMLInputElement).value)
    await page.locator('#nn-network-panel button::-p-text(x₁:)').click()
    await page.locator('#nn-network-panel button::-p-text(Bias)').click()
    assert.equal(await page.$eval('#nn-parameter', (element) => (element as HTMLInputElement).value), pausedValue, 'Number input should reflect the trained parameter after pausing')
    await page.locator('button[aria-label="Reset network"]').click()
    assert.equal(await page.$eval('[data-tour="playground-controls"] strong', (element) => element.textContent), '0', 'Playback should reset normally')
    for (let i = 0; i < 4; i++) await page.locator('button[aria-label="Add hidden layer"]').click()
    for (let i = 0; i < 4; i++) await page.locator('button[aria-label="Add neuron to hidden layer 1"]').click()
    const expandedNetwork = await page.evaluate(() => {
      const diagram = document.querySelector<HTMLElement>('[data-tour="playground-visualization"]')
      if (!diagram) throw new Error('Missing network diagram')
      const nodes = [...diagram.querySelectorAll<HTMLButtonElement>('button[aria-label^="Inspect hidden layer 1 neuron"]')]
        .map((node) => node.getBoundingClientRect())
        .sort((a, b) => a.top - b.top)
      return {
        count: nodes.length,
        overlap: nodes.some((node, index) => index > 0 && node.top < nodes[index - 1].bottom - 1),
        canScroll: diagram.scrollWidth > diagram.clientWidth,
        documentHeight: document.documentElement.scrollHeight,
      }
    })
    assert.equal(expandedNetwork.count, 8, 'Expanded layers should show all neurons')
    assert.equal(expandedNetwork.overlap, false, 'Neuron controls should not overlap')
    assert.ok(expandedNetwork.canScroll, 'Wide networks should scroll inside the diagram')
    assert.equal(expandedNetwork.documentHeight, 768, 'Large networks should not scroll the page')
    await page.focus('[data-tour="playground-visualization"]')
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => (document.querySelector<HTMLElement>('[data-tour="playground-visualization"]')?.scrollLeft ?? 0) > 0)

    await openPlayground(page, 1366, 768)
    const headerClass = await page.$eval('h1', (heading) => heading.closest('.glass-surface')?.className)
    await page.goto(`${origin}/ml/linear-regression`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('h1')
    assert.equal(await page.$eval('h1', (heading) => heading.closest('.glass-surface')?.className), headerClass, 'Header should match other playgrounds')

    for (const [width, height] of [[390, 844], [320, 568], [640, 360]]) {
      await openPlayground(page, width, height)
      await selectPanel(page, 'output')
      const layout = await measureLayout(page)
      assert.equal(layout.documentWidth, width, 'Mobile page should not scroll horizontally')
      assert.equal(layout.documentHeight, height, 'Mobile page should not scroll vertically')
      assert.ok(layout.sections.find((section) => section.name === 'output')?.visible, 'Output panel should be reachable')
      assert.ok((layout.sections.find((section) => section.name === 'output')?.height ?? 0) >= 64, 'Output panel should remain usable at short heights')
      assert.ok(layout.canvasWidth > 0 && Math.abs(layout.canvasWidth - layout.canvasHeight) < 1, 'Mobile output map should remain square')
      const breadcrumbSize = await page.$eval('nav[aria-label="Breadcrumb"] a[href="/ml"]', (link) => {
        const rect = link.getBoundingClientRect()
        return { width: rect.width, height: rect.height }
      })
      assert.ok(breadcrumbSize.width >= 24 && breadcrumbSize.height >= 24, 'Breadcrumb links should have an accessible touch target')
      await page.$eval('#nn-output-panel', (panel) => { panel.scrollTop = panel.scrollHeight })
      const outputControls = await page.evaluate(() => {
        const select = document.querySelector<HTMLSelectElement>('select[aria-label="Inspect data point"]')
        const footer = document.querySelector<HTMLButtonElement>('button[aria-label="Toggle related algorithms"]')
        if (!select || !footer) throw new Error('Missing output controls')
        return { selectBottom: select.getBoundingClientRect().bottom, footerTop: footer.getBoundingClientRect().top }
      })
      assert.ok(outputControls.selectBottom <= outputControls.footerTop + 1, 'Output controls should scroll above the related drawer')
      await selectPanel(page, 'data')
      assert.ok((await measureLayout(page)).sections.find((section) => section.name === 'data')?.visible, 'Data panel should be reachable')
      if (width === 320) {
        await page.focus('[aria-label="Training settings, scroll horizontally for more"]')
        await page.keyboard.press('ArrowRight')
        await page.waitForFunction(() => (document.querySelector<HTMLElement>('[aria-label="Training settings, scroll horizontally for more"]')?.scrollLeft ?? 0) > 0)
        await page.focus('#nn-data-panel')
        await page.keyboard.press('ArrowDown')
        await page.waitForFunction(() => (document.querySelector<HTMLElement>('#nn-data-panel')?.scrollTop ?? 0) > 0)
      }
      await page.focus('#nn-noise')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')
      assert.equal(await page.$eval('#nn-noise', (input) => {
        if (!(input instanceof HTMLInputElement)) throw new Error('Missing noise slider')
        return input.value
      }), '20', 'Noise slider should remain interactive')
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'nn-noise', 'Changing a slider should preserve keyboard focus')
      assert.notEqual(await page.$eval('#nn-noise', (element) => getComputedStyle(element).boxShadow), 'none', 'Slider focus should be visible')
      assert.equal(await page.$eval('#nn-noise', (element) => element.getAttribute('aria-valuetext')), '20% noise')
      await selectPanel(page, 'network')
      assert.ok((await measureLayout(page)).sections.find((section) => section.name === 'network')?.visible, 'Network panel should be reachable')
      await page.locator('button[aria-label="Step one epoch"]').click()
      assert.equal(await page.$eval('[data-tour="playground-controls"] strong', (element) => element.textContent), '1', 'Playback should work on mobile')
      await page.locator('button[aria-label="Inspect hidden layer 1 neuron 2"]').click()
      await selectPanel(page, 'output')
      assert.ok(await page.$('#nn-output-panel canvas[aria-label^="Selected neuron activation"]'), 'Selecting a neuron should update the output map')
    }

    assert.equal(await page.$eval('button[aria-label="Toggle related algorithms"]', (button) => {
      const container = button.parentElement?.parentElement
      if (!container) throw new Error('Missing related algorithms container')
      return getComputedStyle(container).position
    }), 'fixed')
    await page.locator('button[aria-label="Toggle related algorithms"]').click()
    assert.equal(await page.$eval('button[aria-label="Toggle related algorithms"]', (button) => button.getAttribute('aria-expanded')), 'true')
    assert.equal(await page.$eval('#nn-related-algorithms', (element) => getComputedStyle(element, '::-webkit-scrollbar').width), '8px')
    await page.locator('button[aria-label="Toggle related algorithms"]').click()
    assert.equal(await page.$eval('button[aria-label="Toggle related algorithms"]', (button) => button.getAttribute('aria-expanded')), 'false')

    await page.setViewport({ width: 390, height: 844, hasTouch: true, isMobile: true, deviceScaleFactor: 1 })
    await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#nn-network-panel')
    await selectPanel(page, 'data')
    const touchTarget = await page.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>('#nn-data-panel input[type="checkbox"]')
      if (!input?.parentElement) throw new Error('Missing feature checkbox')
      return {
        coarse: matchMedia('(pointer: coarse)').matches,
        height: input.parentElement.getBoundingClientRect().height,
      }
    })
    assert.equal(touchTarget.coarse, true)
    assert.ok(touchTarget.height >= 44, 'Checkbox labels should provide touch-sized targets')
    const touchRange = await page.$eval('#nn-noise', (element) => {
      element.scrollIntoView({ block: 'center' })
      const rect = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, background: style.backgroundImage, color: style.backgroundColor }
    })
    assert.ok(touchRange.height >= 44 && touchRange.background.includes('linear-gradient') && touchRange.color === 'rgba(0, 0, 0, 0)', 'Sliders should provide a touch-sized target and a compact track')
    await page.touchscreen.tap(touchRange.x + touchRange.width * 0.8, touchRange.y + touchRange.height * 0.8)
    await page.waitForFunction(() => Number(document.querySelector<HTMLInputElement>('#nn-noise')?.value) > 10)
    assert.ok(await page.$eval('select[aria-label="Activation"]', (element) => element.getBoundingClientRect().height >= 44), 'Select controls should provide touch-sized targets')
    const touchFeatures = await page.$$('#nn-data-panel input[type="checkbox"]')
    await touchFeatures[2].tap()
    await page.waitForFunction(() => document.querySelectorAll<HTMLInputElement>('#nn-data-panel input[type="checkbox"]')[2]?.checked)
    await selectPanel(page, 'output')
    const outputTarget = await page.$eval('#nn-output-panel input[type="checkbox"]', (input) => input.parentElement?.getBoundingClientRect().height ?? 0)
    assert.ok(outputTarget >= 44, 'Output checkbox labels should provide touch-sized targets')
    await page.tap('#nn-output-panel input[type="checkbox"]')
    await page.waitForFunction(() => !document.querySelector<HTMLInputElement>('#nn-output-panel input[type="checkbox"]')?.checked)
    assert.ok(await page.$eval('select[aria-label="Inspect data point"]', (element) => element.getBoundingClientRect().height >= 44))
    assert.equal((await measureLayout(page)).documentHeight, 844, 'Touch interactions should not cause page scrolling')
    console.log('Neural-network layout checks passed.')
  } finally {
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error('Neural-network layout checks failed:', error)
  process.exitCode = 1
})
