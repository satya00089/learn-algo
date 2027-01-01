import { createSeededRandom } from '@/core/utils'

export const START_TOKEN = '<start>'
export const END_TOKEN = '<end>'
export const UNKNOWN_TOKEN = '<unk>'
export const MAX_PROMPT_TOKENS = 32

export interface TextCorpus {
  train: string[]
  test: string[]
  vocabulary: string[]
}

export function tokenizeText(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? []
}

export function createTextCorpus(seed: number): TextCorpus {
  const sentences: string[] = []
  for (const animal of ['cat', 'dog', 'fox', 'owl']) {
    for (const action of ['sat', 'slept', 'rested']) {
      for (const place of ['mat', 'rug', 'bed', 'sofa']) {
        for (const relation of ['on', 'near', 'under', 'beside']) {
          sentences.push(`the ${animal} ${action} ${relation} the ${place}`)
        }
      }
    }
  }

  const random = createSeededRandom(seed)
  for (let i = sentences.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[sentences[i], sentences[j]] = [sentences[j], sentences[i]]
  }
  const split = Math.floor(sentences.length * 0.8)
  const train = sentences.slice(0, split)
  const test = sentences.slice(split)
  const words = new Set(train.flatMap(tokenizeText))
  const vocabulary = [START_TOKEN, END_TOKEN, UNKNOWN_TOKEN, ...Array.from(words).sort((a, b) => a.localeCompare(b))]
  return { train, test, vocabulary }
}

export function encodeText(text: string, vocabulary: string[]): number[] {
  const unknown = vocabulary.indexOf(UNKNOWN_TOKEN)
  if (unknown < 0) throw new Error('The vocabulary must contain an unknown token.')
  return tokenizeText(text).map((token) => {
    const index = vocabulary.indexOf(token)
    return index < 0 ? unknown : index
  })
}

export function encodeSentence(text: string, vocabulary: string[]): number[] {
  const start = vocabulary.indexOf(START_TOKEN)
  const end = vocabulary.indexOf(END_TOKEN)
  if (start < 0 || end < 0) throw new Error('The vocabulary must contain start and end tokens.')
  return [start, ...encodeText(text, vocabulary), end]
}
