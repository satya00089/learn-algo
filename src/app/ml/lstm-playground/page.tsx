import { AlgorithmStructuredData } from '@/components/AlgorithmStructuredData'
import { LSTMPlayground } from '@/modules/ml/playground'
import { generateMLMetadata } from '../metadata-config'

export const metadata = generateMLMetadata('lstm-playground')

export default function LSTMPlaygroundPage() {
  return (
    <>
      <AlgorithmStructuredData type="ml" route="lstm-playground" />
      <LSTMPlayground />
    </>
  )
}
