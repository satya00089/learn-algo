# Understanding Convolutional Neural Networks

## What is a CNN?

A convolutional neural network (CNN) learns small filters that scan an image. The same filter weights are reused at every position, so a filter can detect a pattern wherever it appears.

This playground classifies simple, original 8 by 8 patterns into six shape families. It is an educational example, not a general-purpose image recognizer.

## From image to prediction

1. A **3 by 3 filter** slides across the image. At each position, the model multiplies the nine input pixels by the filter weights, sums them, and adds a bias. With stride 1 and no padding, an 8 by 8 input produces a 6 by 6 feature map.
2. **ReLU** replaces negative values with zero.
3. **2 by 2 max pooling** keeps the largest value in each non-overlapping region, reducing each map to 3 by 3.
4. A linear classifier and **softmax** convert the pooled features into six class probabilities.

In most machine-learning libraries, the operation called convolution is technically cross-correlation: the filter is applied without flipping its weights. This playground uses that convention.

## Explore the calculation

- Choose an image, filter, window row, and column. The blue outline marks the actual 3 by 3 input window.
- The selected calculation shows the sum of input-times-weight products, the bias, ReLU, and the four values competing in the corresponding pooling region. Displayed values are rounded; the model uses full precision.
- Blue means positive, orange means negative, and white is near zero. Each map has its own color scale.
- The blue 3×3 window slides left to right, then top to bottom, one pixel at a time (stride 1). Use the pause and step buttons beside the window position to stop it and inspect one spot.
- Choose **Draw your own** to paint an 8×8 image (mouse, touch, or arrow keys and Space). The trained model scores it live, so you can see which class your strokes resemble. **Copy** loads the selected dataset image so you can edit it.
- Press **Play**, **Step one epoch**, or **Run to epoch limit** to train. Changing the noise, filter count, learning rate, or seed resets training.

## Training and evaluation

The network learns the filter and classifier weights together with mini-batch gradient descent and backpropagation. Loss is average cross-entropy per image; accuracy is the proportion of correct class predictions.

Choose between two image sets with the **Images** switch. **Toy shapes** is the same original dataset used by the autoencoder playground. Training and held-out images are different one-pixel variants of the same six shape templates, with separately generated pixel noise. Test images are never used for weight updates. Their accuracy does not establish performance on real photographs or unseen shape families.

**Handwritten digits** uses real 8×8 grayscale scans of the digits 0–9: all 1,797 scans from the source set, with about a quarter of each digit held out for testing, taken from the UCI *Optical Recognition of Handwritten Digits* data (E. Alpaydin and C. Kaynak, CC BY 4.0) as distributed with scikit-learn. With ten classes the model has more output weights (410 trainable parameters with 4 filters). Held-out scans are different pictures, but they come from the same collection and the same writers, so treat the accuracy as a classroom demonstration, not a benchmark. The noise slider inverts the brightness of random pixels, which is harsher on grayscale scans than on black-and-white shapes.

Training happens locally. Shared links preserve the seed and settings, not the selected image or trained weights.
