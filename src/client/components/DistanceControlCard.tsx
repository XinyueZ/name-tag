import React, { useEffect, useRef, useState } from 'react'
import {
  DEFAULT_MAX_DISTANCE_METERS,
  MAX_DISTANCE_UNLIMITED_METERS,
  MIN_DISTANCE_METERS,
} from '../../invariant'
import { CameraTipsScheduler } from '../core/CameraTipsScheduler'
import { DistanceFilter } from '../core/DistanceFilter'
import type { LocaleService } from '../core/LocaleService'
import { MdSliderField } from './MdSliderField'

export type DepthModelPhase = 'idle' | 'checking' | 'downloading' | 'initializing' | 'ready' | 'error'

export interface DistanceControlCardProps {
  readonly cameraActive: boolean
  readonly maxDistanceMeters: number
  readonly collapsed: boolean
  readonly showDepthOverlay: boolean
  readonly hasLocalDepthModel: boolean
  readonly depthPhase: DepthModelPhase
  readonly depthDownloadPct: number
  readonly depthMessage: string
  readonly keptCount: number
  readonly filteredOutCount: number
  readonly depthInferMs: number
  readonly locale: LocaleService
  readonly onMaxDistanceChange: (meters: number) => void
  readonly onToggleCollapse: () => void
  readonly onToggleDepthOverlay: () => void
  readonly onPreloadDepthModel: () => void
  readonly onUploadDepthOnnx: (file: File) => void
}

export function DistanceControlCard(props: DistanceControlCardProps): React.JSX.Element {
  const [tipsVisible, setTipsVisible] = useState<boolean>(false)
  const tipsSchedulerRef = useRef<CameraTipsScheduler | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const scheduler = new CameraTipsScheduler(setTipsVisible)
    tipsSchedulerRef.current = scheduler
    return () => {
      scheduler.dispose()
      tipsSchedulerRef.current = null
    }
  }, [])

  useEffect(() => {
    const scheduler = tipsSchedulerRef.current
    if (!scheduler) return
    if (props.cameraActive) {
      scheduler.start()
    } else {
      scheduler.stop()
    }
  }, [props.cameraActive])

  const isUnlimited = DistanceFilter.isUnlimited(props.maxDistanceMeters)
  const badgeText = isUnlimited
    ? props.locale.translate('distance.unlimitedBadge')
    : props.locale.translate('distance.metersBadge', { val: props.maxDistanceMeters.toFixed(1) })
  const tipsText = isUnlimited
    ? props.locale.translate('distance.tipsUnlimited')
    : props.locale.translate('distance.tipsActive', { val: props.maxDistanceMeters.toFixed(1) })
  const busyDepth =
    props.depthPhase === 'checking' ||
    props.depthPhase === 'downloading' ||
    props.depthPhase === 'initializing'
  const showMissingAlert = !props.hasLocalDepthModel && props.depthPhase !== 'ready' && !busyDepth
  const collapseTitle = props.locale.translate(props.collapsed ? 'distance.expand' : 'distance.collapse')

  return (
    <section className="nt-md-card nt-distance-card" aria-label={props.locale.translate('distance.cardTitle')}>
      {tipsVisible ? (
        <div className="nt-distance-tips-bubble" role="status" aria-live="polite">
          <span className="nt-scope-tips-badge">{props.locale.translate('distance.tipsBadge')}</span>
          <span className="nt-scope-tips-text">{tipsText}</span>
        </div>
      ) : null}

      <div className="nt-md-card-header">
        <span className="nt-md-card-title">{props.locale.translate('distance.cardTitle')}</span>
        <div className="nt-card-header-actions">
          <button
            type="button"
            role="switch"
            aria-checked={props.showDepthOverlay}
            className={props.showDepthOverlay ? 'nt-inline-switch is-on' : 'nt-inline-switch'}
            title={props.locale.translate('distance.overlayToggleTitle')}
            onClick={props.onToggleDepthOverlay}
          >
            <span>{props.locale.translate('distance.overlayToggle')}</span>
            <span className="nt-inline-switch-track" aria-hidden="true">
              <span className="nt-inline-switch-thumb" />
            </span>
          </button>
          <button
            type="button"
            className="nt-icon-btn"
            aria-expanded={!props.collapsed}
            aria-label={collapseTitle}
            title={collapseTitle}
            onClick={props.onToggleCollapse}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={props.collapsed ? 'nt-chevron is-collapsed' : 'nt-chevron'}
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>
      </div>

      {!props.collapsed ? (
        <>
          <MdSliderField
            label={props.locale.translate('distance.sliderLabel')}
            badge={badgeText}
            value={props.maxDistanceMeters}
            min={MIN_DISTANCE_METERS}
            max={MAX_DISTANCE_UNLIMITED_METERS}
            step={0.1}
            hint={props.locale.translate('distance.sliderHint')}
            headerAction={
              <button
                type="button"
                className="nt-mini-btn"
                onClick={() => props.onMaxDistanceChange(DEFAULT_MAX_DISTANCE_METERS)}
              >
                {props.locale.translate('match.resetDefault')}
              </button>
            }
            onChange={props.onMaxDistanceChange}
          />

          <div className="nt-toolbar">
            <span className="nt-btn-badge-wrap">
              <button
                type="button"
                className="nt-btn nt-btn-tonal"
                disabled={busyDepth}
                title={showMissingAlert ? props.locale.translate('depth.missingAlert') : undefined}
                onClick={props.onPreloadDepthModel}
              >
                {props.locale.translate('depth.loadBtn')}
              </button>
              {showMissingAlert ? (
                <span
                  className="nt-btn-alert-dot"
                  role="status"
                  aria-label={props.locale.translate('depth.missingAlert')}
                  title={props.locale.translate('depth.missingAlert')}
                >
                  ❗️
                </span>
              ) : null}
            </span>
            <button
              type="button"
              className="nt-btn nt-btn-outlined"
              disabled={busyDepth}
              onClick={() => fileInputRef.current?.click()}
            >
              {props.locale.translate('depth.uploadBtn')}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".onnx"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) props.onUploadDepthOnnx(file)
                e.target.value = ''
              }}
            />
          </div>

          <div className={props.depthPhase === 'error' ? 'nt-banner is-error' : 'nt-banner'}>
            <div>{props.locale.translate('depth.label')}: {props.depthMessage}</div>
            {props.depthPhase === 'downloading' ? (
              <div className="nt-progress-bar" style={{ marginTop: '8px' }}>
                <div className="nt-progress-fill" style={{ width: props.depthDownloadPct + '%' }} />
              </div>
            ) : null}
          </div>

          <div className="nt-stats-grid">
            <div className="nt-stat-box">
              <div className="nt-stat-label">{props.locale.translate('distance.statKept')}</div>
              <div className="nt-stat-val">{props.keptCount}</div>
            </div>
            <div className="nt-stat-box">
              <div className="nt-stat-label">{props.locale.translate('distance.statFiltered')}</div>
              <div className="nt-stat-val">{props.filteredOutCount}</div>
            </div>
            <div className="nt-stat-box">
              <div className="nt-stat-label">{props.locale.translate('distance.statInferMs')}</div>
              <div className="nt-stat-val">
                {props.depthInferMs > 0 ? Math.round(props.depthInferMs) + ' ms' : '--'}
              </div>
            </div>
          </div>
        </>
      ) : null}
    </section>
  )
}