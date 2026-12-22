# Archived narration model

This is the local Kokoro-82M v1.0 ONNX model used to generate the timed Leaf Log narration. It is preserved alongside the tokenizer and configuration so the existing generation script can reproduce the voice and phoneme alignment on another computer.

The upstream model family is [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) and its [ONNX conversion](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX), distributed under Apache-2.0. See the accompanying license. The archived `model_quantized.onnx` has SHA-256 `c0c02b3299fd97c34ea92a98e6d41eaa1a739c8f77bf685aac34bd7b34c1132c`; it differs from the current upstream file and the original revision is unknown. Preserve this exact copy for the narration engine, which expects both waveform and phoneme-duration outputs.

Install the engine's dependencies with `npm ci --prefix scratch/leaf-log-video/neural-narration/engine` from the repository root. The approved audio already exists as WAV files, so dependency installation and model inference are only necessary for generating a new narration.
