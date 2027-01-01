import { AlgorithmStructuredData } from '@/components/AlgorithmStructuredData'
import { AutoencoderPlayground } from '@/modules/ml/playground'
import { generateMLMetadata } from '../metadata-config'

export const metadata = generateMLMetadata('autoencoder-playground')

export default function AutoencoderPlaygroundPage() {
  return (
    <>
      <AlgorithmStructuredData type="ml" route="autoencoder-playground" />
      <AutoencoderPlayground />
    </>
  )
}
