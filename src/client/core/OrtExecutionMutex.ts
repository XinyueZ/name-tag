/**
 * OrtExecutionMutex: Strict OOP FIFO async mutex serializing all ONNX Runtime Web
 * (_OrtCreateSession / _OrtRun) calls across FastSamInferenceEngine and
 * DepthPro2InferenceEngine so non-reentrant Emscripten Asyncify WebGPU/WASM frames
 * never overlap and corrupt the shared WASM stack.
 */
export class OrtExecutionMutex {
  private static tail: Promise<void> = Promise.resolve()

  public static runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const previous = OrtExecutionMutex.tail
    let releaseCurrent: () => void = () => {}
    OrtExecutionMutex.tail = new Promise<void>((resolve) => {
      releaseCurrent = resolve
    })

    return previous
      .catch(() => {})
      .then(async () => {
        try {
          return await task()
        } finally {
          releaseCurrent()
        }
      })
  }
}