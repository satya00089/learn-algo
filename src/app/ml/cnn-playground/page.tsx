import { AlgorithmStructuredData } from '@/components/AlgorithmStructuredData'
import { CNNPlayground } from '@/modules/ml/playground'
import { generateMLMetadata } from '../metadata-config'

export const metadata = generateMLMetadata('cnn-playground')

export default function CNNPlaygroundPage() {
  return (
    <>
      <AlgorithmStructuredData type="ml" route="cnn-playground" />
      <CNNPlayground />
    </>
  )
}
