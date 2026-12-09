import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatCount, formatMs, formatTps } from '../lib/format';

export interface ChartDataPoint {
  ts: number;
  value: number;
  txCount?: number;
  maxTps?: number;
  opsPerBlock?: number | null;
  latencyMs?: number | null;
}

export type ScaleMode = 'auto' | 'linear' | 'log';

interface TimeSeriesChartProps {
  title: string;
  unit: string;
  range: '1h' | '24h' | '7d' | '30d';
  points: ChartDataPoint[];
  color?: string;
  pillTextColor?: string;
  wide?: boolean;
  scaleMode?: ScaleMode;
  zoomDomain?: [number, number] | null;
  onZoomDomain?: (domain: [number, number] | null) => void;
  formatValue?: (v: number) => string;
  hoveredTs: number | null;
  onHoverTs: (ts: number | null) => void;
  emptyHint?: string;
}

function formatAxisTime(ts: number, range: TimeSeriesChartProps['range'], spanMs: number): string {
  const d = new Date(ts);
  if (spanMs <= 48 * 3_600_000 || range === '1h' || range === '24h') {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatTooltipTime(ts: number, range: TimeSeriesChartProps['range'], spanMs: number): string {
  const d = new Date(ts);
  if (spanMs <= 48 * 3_600_000 || range === '1h' || range === '24h') {
    return d.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  }
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

// Monotone cubic Hermite spline (Fritsch-Carlson) so curves stay smooth without overshooting below 0
function buildMonotonePath(coords: Array<{ x: number; y: number }>, maxY: number): string {
  if (coords.length === 0) return '';
  if (coords.length === 1) return `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  if (coords.length === 2) {
    return `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)} L ${coords[1].x.toFixed(1)} ${coords[1].y.toFixed(1)}`;
  }

  const n = coords.length;
  const dx: number[] = [];
  const dy: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dxi = Math.max(0.0001, coords[i + 1].x - coords[i].x);
    dx.push(dxi);
    dy.push(coords[i + 1].y - coords[i].y);
    m.push(dy[i] / dxi);
  }

  const tangents = new Array<number>(n).fill(0);
  tangents[0] = m[0];
  tangents[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (m[i - 1] + m[i]) / 2;
    }
  }

  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(m[i]) < 1e-6) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / m[i];
      const b = tangents[i + 1] / m[i];
      const h = Math.hypot(a, b);
      if (h > 3) {
        const t = 3 / h;
        tangents[i] = t * a * m[i];
        tangents[i + 1] = t * b * m[i];
      }
    }
  }

  const clampY = (y: number) => Math.min(maxY, Math.max(4, y));
  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const step = dx[i] / 3;
    const cp1x = coords[i].x + step;
    const cp1y = clampY(coords[i].y + tangents[i] * step);
    const cp2x = coords[i + 1].x - step;
    const cp2y = clampY(coords[i + 1].y - tangents[i + 1] * step);
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${coords[i + 1].x.toFixed(1)} ${coords[i + 1].y.toFixed(1)}`;
  }
  return d;
}

export function TimeSeriesChart({
  title,
  unit,
  range,
  points,
  color = '#ff886d',
  pillTextColor,
  wide = false,
  scaleMode = 'auto',
  zoomDomain = null,
  onZoomDomain,
  formatValue = formatTps,
  hoveredTs,
  onHoverTs,
  emptyHint = 'Collecting live samples every minute...',
}: TimeSeriesChartProps) {
  const gradId = useId().replace(/:/g, '');
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragSelection, setDragSelection] = useState<{ startX: number; currentX: number } | null>(null);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth > 760 : true,
  );

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 761px)');
    const onChange = () => setIsDesktop(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const useWide = wide && isDesktop;
  const width = useWide ? 1080 : 540;
  const height = 216;
  const padLeft = 10;
  const padRight = 60;
  const padTop = 18;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const sortedAll = useMemo(
    () => [...points].sort((a, b) => a.ts - b.ts),
    [points],
  );

  // Filter visible points to the active zoom domain (synced across charts)
  const visible = useMemo(() => {
    if (!zoomDomain || sortedAll.length === 0) return sortedAll;
    const [zStart, zEnd] = zoomDomain;
    const sliced = sortedAll.filter((p) => p.ts >= zStart && p.ts <= zEnd);
    return sliced.length >= 2 ? sliced : sortedAll;
  }, [sortedAll, zoomDomain]);

  const {
    coords,
    maxVal,
    avgVal,
    minTs,
    maxTs,
    linePath,
    areaPath,
    useLogScale,
    logPivot,
    mapY,
    invY,
  } = useMemo(() => {
    if (visible.length === 0) {
      return {
        coords: [],
        maxVal: 1,
        avgVal: 0,
        minTs: 0,
        maxTs: 1,
        linePath: '',
        areaPath: '',
        useLogScale: false,
        logPivot: 1,
        mapY: () => padTop + plotH,
        invY: () => 0,
      };
    }

    const vals = visible.map((p) => Math.max(0, p.value));
    const sortedVals = [...vals].sort((a, b) => a - b);
    const rawMax = sortedVals[sortedVals.length - 1];
    const p50 = sortedVals[Math.floor(sortedVals.length * 0.5)] ?? 0;
    const p95 = sortedVals[Math.floor(sortedVals.length * 0.95)] ?? rawMax;
    const computedAvg = vals.reduce((acc, v) => acc + v, 0) / vals.length;
    const computedMax = rawMax > 0 ? rawMax * 1.12 : 1;

    // Auto-switch to log1p scale when extreme spikes (>12x P95 and >10x avg) crush normal activity flat
    const hasExtremeSpike =
      rawMax > 0 &&
      visible.length >= 8 &&
      computedAvg > 0 &&
      rawMax / Math.max(p95, computedAvg, 0.0001) >= 12 &&
      rawMax / computedAvg >= 10;

    const isLog = scaleMode === 'log' || (scaleMode === 'auto' && hasExtremeSpike);
    const pivot = Math.max(p50, computedAvg * 0.35, computedMax / 250, 0.01);
    const logDenom = Math.log10(1 + computedMax / pivot);

    const toNorm = (v: number): number => {
      if (computedMax <= 0) return 0;
      if (!isLog) return Math.max(0, Math.min(1, v / computedMax));
      return Math.max(0, Math.min(1, Math.log10(1 + Math.max(0, v) / pivot) / logDenom));
    };

    const yFn = (v: number) => padTop + plotH - toNorm(v) * plotH;
    const invFn = (t: number) => {
      if (!isLog) return computedMax * t;
      return pivot * (Math.pow(1 + computedMax / pivot, t) - 1);
    };

    const firstTs = visible[0].ts;
    const lastTs = visible[visible.length - 1].ts;
    const tsSpan = lastTs - firstTs;

    const mapped = visible.map((p, idx) => {
      const ratio =
        tsSpan > 0
          ? (p.ts - firstTs) / tsSpan
          : visible.length === 1
            ? 0.5
            : idx / (visible.length - 1);
      const x = padLeft + ratio * plotW;
      const y = yFn(p.value);
      return { x, y, point: p };
    });

    const line = buildMonotonePath(mapped, padTop + plotH);
    const area =
      mapped.length >= 2
        ? `${line} L ${mapped[mapped.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${mapped[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
        : '';

    return {
      coords: mapped,
      maxVal: computedMax,
      avgVal: computedAvg,
      minTs: firstTs,
      maxTs: lastTs,
      linePath: line,
      areaPath: area,
      useLogScale: isLog,
      logPivot: pivot,
      mapY: yFn,
      invY: invFn,
    };
  }, [visible, scaleMode, padLeft, padTop, plotW, plotH]);

  // Resolve active hovered point (synced by nearest timestamp across charts)
  const activeCoord = useMemo(() => {
    if (hoveredTs == null || coords.length === 0) return null;
    let best = coords[0];
    let bestDist = Math.abs(coords[0].point.ts - hoveredTs);
    for (let i = 1; i < coords.length; i++) {
      const dist = Math.abs(coords[i].point.ts - hoveredTs);
      if (dist < bestDist) {
        best = coords[i];
        bestDist = dist;
      }
    }
    return best;
  }, [hoveredTs, coords]);

  const displayPoint = activeCoord?.point ?? (visible.length > 0 ? visible[visible.length - 1] : null);
  const peakVal = visible.length > 0 ? Math.max(...visible.map((p) => p.value)) : 0;
  const spanMs = Math.max(0, maxTs - minTs);

  const clientXToSvgX = (clientX: number): number | null => {
    if (!svgRef.current) return null;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * width;
    return Math.max(padLeft, Math.min(padLeft + plotW, relX));
  };

  const findNearestCoord = (svgX: number) => {
    let best = coords[0];
    let bestDist = Math.abs(coords[0].x - svgX);
    for (let i = 1; i < coords.length; i++) {
      const dist = Math.abs(coords[i].x - svgX);
      if (dist < bestDist) {
        best = coords[i];
        bestDist = dist;
      }
    }
    return best;
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!onZoomDomain || coords.length < 4) return;
    const svgX = clientXToSvgX(e.clientX);
    if (svgX == null) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragSelection({ startX: svgX, currentX: svgX });
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (coords.length === 0) return;
    const svgX = clientXToSvgX(e.clientX);
    if (svgX == null) return;

    if (dragSelection) {
      setDragSelection((prev) => (prev ? { ...prev, currentX: svgX } : null));
    }

    const best = findNearestCoord(svgX);
    onHoverTs(best.point.ts);
  };

  const finishDrag = () => {
    if (!dragSelection || !onZoomDomain) {
      setDragSelection(null);
      return;
    }
    const leftX = Math.min(dragSelection.startX, dragSelection.currentX);
    const rightX = Math.max(dragSelection.startX, dragSelection.currentX);
    setDragSelection(null);

    if (rightX - leftX < 10 || maxTs <= minTs) return;
    const fracStart = (leftX - padLeft) / plotW;
    const fracEnd = (rightX - padLeft) / plotW;
    const nextStart = minTs + fracStart * (maxTs - minTs);
    const nextEnd = minTs + fracEnd * (maxTs - minTs);

    const matching = sortedAll.filter((p) => p.ts >= nextStart && p.ts <= nextEnd);
    if (matching.length >= 2) {
      onZoomDomain([matching[0].ts, matching[matching.length - 1].ts]);
    }
  };

  const yTicks = [1, 0.667, 0.333, 0];
  const xTickFractions =
    visible.length >= 2 && maxTs > minTs ? (useWide ? [0, 0.2, 0.4, 0.6, 0.8, 1] : [0, 0.33, 0.66, 1]) : [];
  const avgY = mapY(avgVal);

  const tooltipLeftPct = activeCoord ? Math.max(4, Math.min(96, (activeCoord.x / width) * 100)) : 0;
  const alignRight = tooltipLeftPct > 55;

  const selLeft = dragSelection ? Math.min(dragSelection.startX, dragSelection.currentX) : 0;
  const selWidth = dragSelection ? Math.abs(dragSelection.currentX - dragSelection.startX) : 0;

  return (
    <div className="card">
      <div className="card-header" style={{ padding: '13px 16px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
            <h3 className="card-title">{title}</h3>
            {useLogScale && (
              <span
                className="badge"
                style={{ fontSize: 10, padding: '1px 6px' }}
                title={`Logarithmic Y-scale (pivot ${formatValue(logPivot)}) so baseline activity stays visible alongside spikes`}
              >
                LOG Y
              </span>
            )}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
            {activeCoord ? (
              <span className="mono" style={{ color: 'var(--text-primary)' }}>
                {formatTooltipTime(activeCoord.point.ts, range, spanMs)}
              </span>
            ) : (
              <>
                Peak: <span className="mono">{formatValue(peakVal)} {unit}</span>
                {visible.length > 1 && (
                  <>
                    {' '}· Avg: <span className="mono">{formatValue(avgVal)} {unit}</span>
                  </>
                )}
              </>
            )}
          </div>
        </div>
        <span
          className="mono"
          style={{
            background: color,
            color: pillTextColor ?? (color === '#ff886d' ? '#2c2a2a' : '#ffffff'),
            fontWeight: 600,
            fontSize: 12,
            padding: '3px 9px',
            borderRadius: 6,
            whiteSpace: 'nowrap',
          }}
        >
          {displayPoint ? `${formatValue(displayPoint.value)} ${unit}` : `— ${unit}`}
        </span>
      </div>

      <div className="card-body" style={{ padding: '10px 14px 12px', position: 'relative' }}>
        {visible.length === 0 ? (
          <div
            style={{
              height: 185,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--text-muted)',
              fontSize: 13,
            }}
          >
            {emptyHint}
          </div>
        ) : (
          <div className="chart-stage">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${width} ${height}`}
              style={{
                width: '100%',
                height: 'auto',
                display: 'block',
                touchAction: 'none',
                cursor: dragSelection ? 'col-resize' : 'crosshair',
                userSelect: 'none',
              }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishDrag}
              onPointerCancel={() => setDragSelection(null)}
              onPointerLeave={() => {
                if (!dragSelection) onHoverTs(null);
              }}
              onDoubleClick={() => onZoomDomain?.(null)}
            >
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity="0.22" />
                  <stop offset="100%" stopColor={color} stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {/* Y-axis gridlines & labels */}
              {yTicks.map((t) => {
                const y = padTop + plotH * (1 - t);
                const val = t === 0 ? 0 : invY(t);
                return (
                  <g key={t}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={padLeft + plotW}
                      y2={y}
                      stroke={t === 0 ? 'var(--chart-axis)' : 'var(--chart-grid)'}
                      strokeDasharray={t === 0 ? undefined : '3 3'}
                    />
                    <text x={padLeft + plotW + 8} y={y + 3.5} fontSize="10" fill="var(--text-caption)" fontFamily="var(--font-mono)">
                      {formatValue(val)}
                    </text>
                  </g>
                );
              })}

              {/* Window average reference line */}
              {visible.length > 1 && avgVal > 0 && avgVal < maxVal && (
                <line
                  x1={padLeft}
                  y1={avgY}
                  x2={padLeft + plotW}
                  y2={avgY}
                  stroke={color}
                  strokeOpacity="0.35"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
              )}

              {/* X-axis timestamp labels */}
              {xTickFractions.map((frac) => {
                const x = padLeft + frac * plotW;
                const ts = minTs + frac * (maxTs - minTs);
                const anchor = frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle';
                return (
                  <text
                    key={frac}
                    x={x}
                    y={height - 7}
                    textAnchor={anchor}
                    fontSize="10"
                    fill="var(--text-caption)"
                    fontFamily="var(--font-mono)"
                  >
                    {formatAxisTime(ts, range, spanMs)}
                  </text>
                );
              })}

              {/* Area & smooth monotone curve */}
              {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
              {linePath && (
                <path
                  d={linePath}
                  fill="none"
                  stroke={color}
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}

              {/* Drag-to-zoom selection brush */}
              {dragSelection && selWidth > 2 && (
                <rect
                  x={selLeft}
                  y={padTop}
                  width={selWidth}
                  height={plotH}
                  fill={color}
                  fillOpacity="0.16"
                  stroke={color}
                  strokeOpacity="0.65"
                  strokeWidth="1"
                />
              )}

              {/* Latest dot when not hovering */}
              {!activeCoord && coords.length > 0 && (
                <circle
                  cx={coords[coords.length - 1].x}
                  cy={coords[coords.length - 1].y}
                  r="3.5"
                  fill={color}
                  stroke="var(--bg-surface)"
                  strokeWidth="1.5"
                />
              )}

              {/* Interactive synchronized hover crosshair + highlighted point */}
              {activeCoord && !dragSelection && (
                <g>
                  <line
                    x1={activeCoord.x}
                    y1={padTop}
                    x2={activeCoord.x}
                    y2={padTop + plotH}
                    stroke="var(--text-primary)"
                    strokeOpacity="0.35"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                  />
                  <line
                    x1={padLeft}
                    y1={activeCoord.y}
                    x2={padLeft + plotW}
                    y2={activeCoord.y}
                    stroke={color}
                    strokeOpacity="0.28"
                    strokeDasharray="2 3"
                    strokeWidth="1"
                  />
                  <circle cx={activeCoord.x} cy={activeCoord.y} r="7" fill={color} fillOpacity="0.22" />
                  <circle
                    cx={activeCoord.x}
                    cy={activeCoord.y}
                    r="4"
                    fill={color}
                    stroke="var(--bg-surface)"
                    strokeWidth="2"
                  />
                </g>
              )}
            </svg>

            {/* Floating point-in-time tooltip */}
            {activeCoord && !dragSelection && (
              <div
                className="chart-tooltip"
                style={{
                  left: `${tooltipLeftPct}%`,
                  transform: alignRight ? 'translateX(calc(-100% - 10px))' : 'translateX(10px)',
                }}
              >
                <div className="chart-tooltip-time">{formatTooltipTime(activeCoord.point.ts, range, spanMs)}</div>
                <div className="chart-tooltip-val">
                  <span className="chart-tooltip-dot" style={{ background: color }} />
                  {formatValue(activeCoord.point.value)} {unit}
                </div>
                {activeCoord.point.maxTps != null && activeCoord.point.maxTps > activeCoord.point.value && (
                  <div className="chart-tooltip-meta">
                    Hour peak: {formatValue(activeCoord.point.maxTps)} {unit}
                  </div>
                )}
                {activeCoord.point.txCount != null && (
                  <div className="chart-tooltip-meta">
                    Volume: {formatCount(activeCoord.point.txCount)} txns
                  </div>
                )}
                {activeCoord.point.opsPerBlock != null && (
                  <div className="chart-tooltip-meta">
                    Density: {activeCoord.point.opsPerBlock.toFixed(1)} ops/blk
                  </div>
                )}
                {activeCoord.point.latencyMs != null && (
                  <div className="chart-tooltip-meta">
                    Settlement: {formatMs(activeCoord.point.latencyMs)}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
