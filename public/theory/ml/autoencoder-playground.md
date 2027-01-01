# Understanding Autoencoders

## What is an autoencoder?

An autoencoder learns to map an input into a compact **latent code** and then reconstruct an output from that code:

```text
noisy pixels -> encoder -> bottleneck -> decoder -> reconstructed pixels
```

In this playground, an 8 by 8 image has 64 input values. The encoder uses a 16-unit hidden layer and a smaller bottleneck; the decoder uses another 16-unit hidden layer to reconstruct 64 pixels. The hidden layers and bottleneck use tanh, while the output uses sigmoid to keep each pixel between 0 and 1.

The bottleneck limits how many values describe an image. This is a dimensionality reduction demonstration, not a claim about actual file-size savings: the model weights and numeric precision also require storage.

## Denoising and training

The input is corrupted by randomly flipping pixels. The noise stays fixed until you change the noise level or regenerate the data. The model learns to reconstruct the corresponding **clean target**, making this a denoising autoencoder. At 0% noise it becomes a basic reconstruction task.

The training loss is mean squared error (MSE), averaged across pixels and training examples:

$$
\mathrm{MSE} = \frac{1}{64}\sum_{i=1}^{64}(\hat{x}_i - x_i)^2
$$

Mini-batch gradient descent updates the weights through backpropagation. The held-out images are never used for weight updates.

## Explore

1. Select an image and compare the clean target with the noisy input.
2. Press **Play**, **Step one epoch**, or **Run to epoch limit**. Watch the reconstruction and the train/test loss change.
3. Change the number of bottleneck units or noise level. These settings reset training.
4. Move a bottleneck value to see how the decoder responds. This changes only the displayed code, not the model weights. **Use encoded values** returns to the actual encoder output.
5. The latent plot shows the first two code values. If the code has more than two units, this is only a projection, not the full representation.

The dataset contains original 8 by 8 toy shapes. Training and held-out images are different one-pixel variants of the same six shape templates, with separately generated pixel noise. A low test loss here does not establish generalization to real photographs or unseen shape families.

Training happens locally. Shared links preserve the seed and settings, not selected images, edited code values, or trained weights.
