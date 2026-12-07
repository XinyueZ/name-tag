import { MAX_DISTANCE_UNLIMITED_METERS, MIN_DISTANCE_METERS, type BoundingBox } from '../../invariant'
import type { DepthMapFrame } from './DepthPro2InferenceEngine'

export interface DistanceFilterResult {
  readonly kept: readonly BoundingBox[]
  readonly filteredOut: readonly BoundingBox[]
  readonly active: boolean
}

/**
 * DistanceFilter: Pure static OOP depth-gating layer placed directly above
 * GranularityFilter and overriding ALL scope filters (All / Human Face / custom).
 * Estimates each FastSAM-s segment's robust median metric depth (meters) and drops
 * segments farther than maxDistanceMeters.
 */
export class DistanceFilter {
  private static readonly MIN_VALID_DEPTH = 0.05
  private static readonly MAX_VALID_DEPTH = 200.0

  public static isUnlimited(maxDistanceMeters: number): boolean {
    return !Number.isFinite(maxDistanceMeters) || maxDistanceMeters >= MAX_DISTANCE_UNLIMITED_METERS
  }

  public static clampDistance(raw: number): number {
    if (!Number.isFinite(raw)) return MAX_DISTANCE_UNLIMITED_METERS
    const clamped = Math.max(MIN_DISTANCE_METERS, Math.min(MAX_DISTANCE_UNLIMITED_METERS, raw))
    return Number(clamped.toFixed(1))
  }

  public static sampleDepthAtFramePoint(frameX: number, frameY: number, depthFrame: DepthMapFrame): number | null {
    if (depthFrame.cropW <= 0 || depthFrame.cropH <= 0) return null
    const nx = (frameX - depthFrame.cropX) / depthFrame.cropW
    const ny = (frameY - depthFrame.cropY) / depthFrame.cropH
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null
    const dx = Math.min(depthFrame.width - 1, Math.max(0, Math.floor(nx * depthFrame.width)))
    const dy = Math.min(depthFrame.height - 1, Math.max(0, Math.floor(ny * depthFrame.height)))
    const val = depthFrame.values[dy * depthFrame.width + dx]
    if (!Number.isFinite(val) || val < DistanceFilter.MIN_VALID_DEPTH || val > DistanceFilter.MAX_VALID_DEPTH) {
      return null
    }
    return val
  }

  public static sampleSegmentMedianDepth(box: BoundingBox, depthFrame: DepthMapFrame): number | null {
    const samples: number[] = []
    const bw = Math.max(1, box.x2 - box.x1)
    const bh = Math.max(1, box.y2 - box.y1)
    const hasMask = Boolean(box.maskData && box.maskWidth && box.maskHeight && depthFrame.frameWidth > 0 && depthFrame.frameHeight > 0)
    const gridN = 8

    for (let gy = 0; gy < gridN; gy += 1) {
      const fracY = hasMask ? (gy + 0.5) / gridN : 0.2 + ((gy + 0.5) / gridN) * 0.6
      const fy = box.y1 + bh * fracY
      for (let gx = 0; gx < gridN; gx += 1) {
        const fracX = hasMask ? (gx + 0.5) / gridN : 0.2 + ((gx + 0.5) / gridN) * 0.6
        const fx = box.x1 + bw * fracX
        if (hasMask) {
          const mw = box.maskWidth as number
          const mh = box.maskHeight as number
          const mx = Math.min(mw - 1, Math.max(0, Math.floor((fx / depthFrame.frameWidth) * mw)))
          const my = Math.min(mh - 1, Math.max(0, Math.floor((fy / depthFrame.frameHeight) * mh)))
          if ((box.maskData as Uint8Array)[my * mw + mx] === 0) continue
        }
        const d = DistanceFilter.sampleDepthAtFramePoint(fx, fy, depthFrame)
        if (d !== null) samples.push(d)
      }
    }

    if (samples.length === 0) {
      const cx = (box.x1 + box.x2) * 0.5
      const cy = (box.y1 + box.y2) * 0.5
      const centerDepth = DistanceFilter.sampleDepthAtFramePoint(cx, cy, depthFrame)
      return centerDepth !== null ? Number(centerDepth.toFixed(2)) : null
    }

    samples.sort((a, b) => a - b)
    const median = samples[Math.floor(samples.length * 0.5)]
    return Number(median.toFixed(2))
  }

  public static filterBoxes(
    boxes: readonly BoundingBox[],
    depthFrame: DepthMapFrame | null,
    maxDistanceMeters: number,
  ): DistanceFilterResult {
    if (depthFrame === null || boxes.length === 0) {
      return { kept: boxes, filteredOut: [], active: false }
    }
    const unlimited = DistanceFilter.isUnlimited(maxDistanceMeters)
    const kept: BoundingBox[] = []
    const filteredOut: BoundingBox[] = []

    for (let i = 0; i < boxes.length; i += 1) {
      const raw = boxes[i]
      const dist = DistanceFilter.sampleSegmentMedianDepth(raw, depthFrame)
      const annotated: BoundingBox = dist !== null ? { ...raw, distanceMeters: dist } : raw
      if (unlimited || dist === null || dist <= maxDistanceMeters) {
        kept.push(annotated)
      } else {
        filteredOut.push(annotated)
      }
    }

    return {
      kept,
      filteredOut,
      active: !unlimited,
    }
  }
}