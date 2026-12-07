import * as ort from 'onnxruntime-web/webgpu'
import { API_ORT_PREFIX, DEFAULT_CAMERA_HFOV_DEG } from '../../invariant'
import type { ExecutionProviderKind } from './FastSamInferenceEngine'
import { OrtExecutionMutex } from './OrtExecutionMutex'

export interface DepthMapFrame {
  readonly values: Float32Array
  readonly width: number
  readonly height: number
  readonly cropX: number
  readonly cropY: number
  readonly cropW: number
  readonly cropH: number
  readonly frameWidth: number
  readonly frameHeight: number
  readonly inferMs: number
  readonly timestamp: number
}

/**
 * DepthPro2InferenceEngine: 100% browser client-side OOP wrapper for Apple Depth Pro 2 S
 * ONNX (FP16, focal-free or auto-focal), running via onnxruntime-web WebGPU/WASM and
 * serialized with FastSAM-s via OrtExecutionMutex.
 */
export class DepthPro2InferenceEngine {
  private static readonly DEFAULT_HEIGHT = 384
  private static readonly DEFAULT_WIDTH = 672

  private session: ort.InferenceSession | null = null
  private activeEp: ExecutionProviderKind = 'wasm'
  private inputName = 'pixel_values'
  private focalInputName: string | null = 'f_px'
  private outputName = 'depth_meters'
  private inputHeight = DepthPro2InferenceEngine.DEFAULT_HEIGHT
  private inputWidth = DepthPro2InferenceEngine.DEFAULT_WIDTH
  private offscreenCanvas: HTMLCanvasElement | null = null
  private offscreenCtx: CanvasRenderingContext2D | null = null
  private inputBuffer: Float32Array | null = null

  public isReady(): boolean {
    return this.session !== null
  }

  public getExecutionProvider(): ExecutionProviderKind {
    return this.activeEp
  }

  public getInputSize(): { readonly width: number; readonly height: number } {
    return { width: this.inputWidth, height: this.inputHeight }
  }

  private static configureOrtEnvironment(): void {
    ort.env.wasm.wasmPaths = API_ORT_PREFIX
    ort.env.wasm.proxy = false
    const isolated = typeof globalThis.crossOriginIsolated === 'boolean' && globalThis.crossOriginIsolated
    ort.env.wasm.numThreads = isolated ? 4 : 1
    ort.env.logLevel = 'warning'
  }

  private static async hasUsableWebGpu(): Promise<boolean> {
    try {
      const nav = globalThis.navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }
      if (!nav || !nav.gpu) return false
      const adapter = await nav.gpu.requestAdapter()
      return adapter !== null && adapter !== undefined
    } catch {
      return false
    }
  }

  public static computeFocalPx(width: number, hfovDeg = DEFAULT_CAMERA_HFOV_DEG): number {
    const safeFov = Math.max(15, Math.min(150, hfovDeg))
    return (0.5 * width) / Math.tan((safeFov * Math.PI) / 360)
  }

  public static computeCoverCrop(
    frameW: number,
    frameH: number,
    targetW: number,
    targetH: number,
  ): { readonly cropX: number; readonly cropY: number; readonly cropW: number; readonly cropH: number } {
    const scale = Math.max(targetW / Math.max(1, frameW), targetH / Math.max(1, frameH))
    const cropW = targetW / scale
    const cropH = targetH / scale
    const cropX = (frameW - cropW) * 0.5
    const cropY = (frameH - cropH) * 0.5
    return { cropX, cropY, cropW, cropH }
  }

  /** Google Turbo colormap (Apache-2.0) polynomial approximation: t in [0, 1] -> [R, G, B]. */
  public static turboRgb(tRaw: number): readonly [number, number, number] {
    const t = Math.min(1, Math.max(0, tRaw))
    const r = 0.13572138 + t * (4.6153926 + t * (-42.66032258 + t * (132.13108234 + t * (-152.94239396 + t * 59.28637943))))
    const g = 0.09140261 + t * (2.19418839 + t * (4.84296658 + t * (-14.18503333 + t * (4.27729857 + t * 2.82956604))))
    const b = 0.1066733 + t * (12.64194608 + t * (-60.58204836 + t * (110.36276771 + t * (-89.90310912 + t * 27.34824973))))
    return [
      Math.round(255 * Math.min(1, Math.max(0, r))),
      Math.round(255 * Math.min(1, Math.max(0, g))),
      Math.round(255 * Math.min(1, Math.max(0, b))),
    ]
  }

  public async initialize(modelBuffer: ArrayBuffer): Promise<ExecutionProviderKind> {
    await this.dispose()
    DepthPro2InferenceEngine.configureOrtEnvironment()
    const bytes = new Uint8Array(modelBuffer)
    const canWebGpu = await DepthPro2InferenceEngine.hasUsableWebGpu()

    if (canWebGpu) {
      try {
        this.session = await OrtExecutionMutex.runExclusive(() =>
          ort.InferenceSession.create(bytes, {
            executionProviders: ['webgpu', 'wasm'],
            graphOptimizationLevel: 'all',
          }),
        )
        this.activeEp = 'webgpu'
      } catch {
        this.session = null
      }
    }

    if (this.session === null) {
      this.session = await OrtExecutionMutex.runExclusive(() =>
        ort.InferenceSession.create(bytes, {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all',
        }),
      )
      this.activeEp = 'wasm'
    }

    this.inspectSignature()
    return this.activeEp
  }

  private inspectSignature(): void {
    if (this.session === null) return
    const inNames = this.session.inputNames
    this.inputName = inNames.find((n) => n !== 'f_px') ?? inNames[0] ?? 'pixel_values'
    this.focalInputName = inNames.includes('f_px') ? 'f_px' : null
    this.outputName = this.session.outputNames.includes('depth_meters')
      ? 'depth_meters'
      : (this.session.outputNames[0] ?? 'depth_meters')
    try {
      const meta = (this.session as unknown as {
        inputMetadata?: Record<string, { dimensions?: readonly (number | string)[] }>
      }).inputMetadata?.[this.inputName]
      const dims = meta?.dimensions
      if (dims && dims.length === 4 && typeof dims[2] === 'number' && typeof dims[3] === 'number' && dims[2] > 0 && dims[3] > 0) {
        this.inputHeight = dims[2]
        this.inputWidth = dims[3]
      } else {
        this.inputHeight = DepthPro2InferenceEngine.DEFAULT_HEIGHT
        this.inputWidth = DepthPro2InferenceEngine.DEFAULT_WIDTH
      }
    } catch {
      this.inputHeight = DepthPro2InferenceEngine.DEFAULT_HEIGHT
      this.inputWidth = DepthPro2InferenceEngine.DEFAULT_WIDTH
    }
    this.inputBuffer = new Float32Array(3 * this.inputHeight * this.inputWidth)
  }

  private ensureCanvas(w: number, h: number): CanvasRenderingContext2D {
    if (this.offscreenCanvas === null) {
      this.offscreenCanvas = document.createElement('canvas')
      this.offscreenCtx = this.offscreenCanvas.getContext('2d', { willReadFrequently: true })
    }
    if (this.offscreenCanvas.width !== w || this.offscreenCanvas.height !== h) {
      this.offscreenCanvas.width = w
      this.offscreenCanvas.height = h
    }
    if (this.offscreenCtx === null) {
      throw new Error('Failed to acquire 2D canvas context for depth preprocessing')
    }
    return this.offscreenCtx
  }

  public async estimateFrame(video: HTMLVideoElement, hfovDeg = DEFAULT_CAMERA_HFOV_DEG): Promise<DepthMapFrame> {
    if (this.session === null) {
      throw new Error('DepthPro2InferenceEngine is not initialized')
    }
    const frameW = video.videoWidth
    const frameH = video.videoHeight
    const targetW = this.inputWidth
    const targetH = this.inputHeight
    const crop = DepthPro2InferenceEngine.computeCoverCrop(frameW, frameH, targetW, targetH)
    const ctx = this.ensureCanvas(targetW, targetH)
    ctx.drawImage(video, crop.cropX, crop.cropY, crop.cropW, crop.cropH, 0, 0, targetW, targetH)
    const rgba = ctx.getImageData(0, 0, targetW, targetH).data

    const hw = targetW * targetH
    if (this.inputBuffer === null || this.inputBuffer.length !== 3 * hw) {
      this.inputBuffer = new Float32Array(3 * hw)
    }
    const dst = this.inputBuffer
    const inv255 = 1 / 255
    for (let i = 0; i < hw; i += 1) {
      const p = i * 4
      dst[i] = rgba[p] * inv255
      dst[hw + i] = rgba[p + 1] * inv255
      dst[2 * hw + i] = rgba[p + 2] * inv255
    }

    const feeds: Record<string, ort.Tensor> = {
      [this.inputName]: new ort.Tensor('float32', dst, [1, 3, targetH, targetW]),
    }
    if (this.focalInputName !== null) {
      const fx = DepthPro2InferenceEngine.computeFocalPx(targetW, hfovDeg)
      feeds[this.focalInputName] = new ort.Tensor('float32', Float32Array.of(fx), [1])
    }

    const activeSession = this.session
    const t0 = performance.now()
    const outputs = await OrtExecutionMutex.runExclusive(() => activeSession.run(feeds))
    const inferMs = performance.now() - t0
    const outTensor = outputs[this.outputName] ?? outputs[Object.keys(outputs)[0]]
    const raw = outTensor.data as Float32Array
    const values = new Float32Array(raw.length)
    values.set(raw)
    for (const key of Object.keys(outputs)) {
      outputs[key]?.dispose?.()
    }

    return {
      values,
      width: targetW,
      height: targetH,
      cropX: crop.cropX,
      cropY: crop.cropY,
      cropW: crop.cropW,
      cropH: crop.cropH,
      frameWidth: frameW,
      frameHeight: frameH,
      inferMs,
      timestamp: Date.now(),
    }
  }

  public async dispose(): Promise<void> {
    if (this.session !== null) {
      try {
        await this.session.release()
      } catch {
        // ignore release failures
      }
      this.session = null
    }
  }
}