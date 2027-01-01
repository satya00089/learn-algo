# Understanding LSTMs

## What is an LSTM?

A long short-term memory network (LSTM) is a recurrent neural network that processes a sequence one token at a time. It keeps a **cell state** (memory) and a **hidden state** (the information exposed to the next step). The same weights are reused at every position.

This playground trains a small word-level model to predict the next token in an original synthetic corpus. It is an educational example, not a pretrained assistant or a general language model.

## How the gates work

For each token, the forget, input, and output gates produce values between 0 and 1. The candidate contains possible new information between -1 and 1.

$$
c_t = f_t \odot c_{t-1} + i_t \odot g_t,
\qquad
h_t = o_t \odot \tanh(c_t)
$$

- **Forget gate** $f_t$: how much of the previous cell state to retain.
- **Input gate** $i_t$: how much of the candidate to write.
- **Candidate** $g_t$: the possible new information.
- **Output gate** $o_t$: how much of the updated memory to expose.

The playground shows these values for one selected hidden unit. The displayed values are computed from the current model and token; the equation is rounded for readability.

## Training and predictions

The input words are mapped to learned embeddings. A softmax output assigns probabilities to possible next tokens. Training minimizes average next-token cross-entropy using mini-batch gradient descent and backpropagation through time, with gradient clipping.

The corpus is split by **whole sentences** before training. Test sentences are evaluated but never used for weight updates. The loss is measured on each next token with its earlier words provided as context; lower loss is better. More than one continuation can be reasonable.

The optional basic RNN uses the same corpus, hidden width, learning rate, and epochs, but has fewer parameters and no LSTM cell or gates. A simple example does not guarantee that either model wins.

## Try it

1. Press **Play**, **Step one epoch**, or **Run to epoch limit** to train. Pause before changing model settings; changing them resets training.
2. Select a token in the timeline and a hidden unit to inspect that step's gate values and memory. Token steps do not train the model.
3. Enter text or choose a training or held-out example prefix. Your text is used for prediction, not training. The prediction panel shows the five most likely next tokens and, when available, the observed next word.
4. Compare train and test loss, then enable **Compare a basic RNN** to train both models from the beginning under the same settings.

Text is lowercased and punctuation is ignored. Words outside the training vocabulary are represented by `<unk>`; its embedding is not trained in this toy corpus, so predictions with unknown words may be unreliable. Only the most recent 32 words are processed. Training and predictions run locally, but avoid entering sensitive text. Shared links include settings and seed, not your prompt or trained weights.
