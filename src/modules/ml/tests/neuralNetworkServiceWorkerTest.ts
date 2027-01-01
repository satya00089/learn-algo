import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'

interface TestRequest {
  method: string
  url: string
  destination: string
}

interface TestFetchEvent {
  request: TestRequest
  respondWith: (response: Promise<Response | undefined>) => void
}

async function main() {
  const origin = 'https://example.test'
  const route = '/ml/neural-network-playground'
  const cached = new Map<string, Response>()
  const handlers = new Map<string, (event: TestFetchEvent) => void>()
  let online = false
  const cacheKey = (request: TestRequest | string) =>
    typeof request === 'string' ? new URL(request, origin).href : request.url
  const cache = {
    match: (request: TestRequest | string) => Promise.resolve(cached.get(cacheKey(request))?.clone()),
    put: (request: TestRequest, response: Response) => { cached.set(cacheKey(request), response); return Promise.resolve() },
  }
  const caches = {
    match: cache.match,
    open: () => Promise.resolve(cache),
  }
  const self = {
    location: { origin },
    addEventListener: (name: string, handler: (event: TestFetchEvent) => void) => handlers.set(name, handler),
  }
  const fetch = () => online
    ? Promise.resolve(new Response('network', { status: 200 }))
    : Promise.reject(new TypeError('Offline'))
  runInNewContext(readFileSync(join(process.cwd(), 'public', 'sw.js'), 'utf8'), {
    self, caches, fetch, URL, Response, Headers, console,
  })
  const onFetch = handlers.get('fetch')
  if (!onFetch) throw new Error('Service worker did not register a fetch handler')
  const request = async (path: string, destination = 'document', method = 'GET') => {
    let response: Promise<Response | undefined> | undefined
    onFetch({
      request: { url: new URL(path, origin).href, method, destination },
      respondWith: (value) => { response = value },
    })
    return response ? await response : undefined
  }

  cached.set(`${origin}/`, new Response('home'))
  cached.set(`${origin}${route}`, new Response('playground'))
  assert.equal(await (await request(`${route}?dataset=xor`))?.text(), 'playground', 'Shared links should use the cached playground')
  cached.set(`${origin}${route}?dataset=xor`, new Response('exact configuration'))
  assert.equal(await (await request(`${route}?dataset=xor`))?.text(), 'exact configuration', 'Exact cached responses should take priority')
  const lstmRoute = '/ml/lstm-playground'
  cached.set(`${origin}${lstmRoute}`, new Response('lstm playground'))
  assert.equal(await (await request(`${lstmRoute}?units=4`))?.text(), 'lstm playground', 'Shared LSTM links should use the cached playground')
  const autoencoderRoute = '/ml/autoencoder-playground'
  cached.set(`${origin}${autoencoderRoute}`, new Response('autoencoder playground'))
  assert.equal(await (await request(`${autoencoderRoute}?code=2`))?.text(), 'autoencoder playground', 'Shared autoencoder links should use the cached playground')
  const cnnRoute = '/ml/cnn-playground'
  cached.set(`${origin}${cnnRoute}`, new Response('cnn playground'))
  assert.equal(await (await request(`${cnnRoute}?filters=2`))?.text(), 'cnn playground', 'Shared CNN links should use the cached playground')
  cached.set(`${origin}/other`, new Response('other page'))
  assert.equal(await (await request('/other?value=1'))?.text(), 'home', 'Unrelated query routes should not use the playground fallback')
  cached.delete(`${origin}${route}`)
  assert.equal(await (await request(`${route}?dataset=spiral`))?.text(), 'home', 'Missing playground cache should retain the existing fallback')
  assert.equal((await request(`${route}?dataset=spiral`, 'script'))?.status, 503, 'Non-document requests should not use document fallbacks')
  assert.equal(await request(route, 'document', 'POST'), undefined, 'Non-GET requests should not be intercepted')

  online = true
  assert.equal(await (await request(route))?.text(), 'network', 'Online requests should prefer the network')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(await cached.get(`${origin}${route}`)?.text(), 'network', 'Successful network responses should be cached')
  console.log('Neural-network service worker checks passed.')
}

main().catch((error: unknown) => {
  console.error('Neural-network service worker checks failed:', error)
  process.exitCode = 1
})
