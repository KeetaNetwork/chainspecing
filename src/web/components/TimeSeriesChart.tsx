import React from 'react';
import { formatTps } from '../lib/format';

interface ChartPoint {
  ts: number;
  value: number;
}

interface TimeSeriesChartProps {
  title: string;
  unit: string;
  points: ChartPoint[];
  color?: string;
  emptyHint?: string;
}

export function TimeSeriesChart({
  title,
  unit,
  points,
  color = '#ff886d',
  emptyHint = 'Collecting live samples every minute...',
}: TimeSeriesChartProps) {
  const width = 500;
  const height = 180;
  const padLeft = 10;
  const padRight = 56;
  const padTop = 16;
  const padBottom = 24;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const safePoints = points.length >= 2 ? points : points.length === 1 ? [points[0], points[0]] : [];
  const maxVal = safePoints.length ? Math.max(...safePoints.map((p) => p.value), 0.1) : 1;
  const latestVal = safePoints.length ? safePoints[safePoints.length - 1].value : 0;
  const peakVal = safePoints.length ? Math.max(...safePoints.map((p) => p.value)) : 0;

  const coords = safePoints.map((p, idx) => {
    const x = padLeft + (idx / Math.max(1, safePoints.length - 1)) * plotW;
    const y = padTop + plotH - (p.value / maxVal) * plotH;
    return { x, y, ts: p.ts, value: p.value };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : '';

  const ticks = [1, 0.5, 0];

  return (
    <div className="card">
      <div className="card-header" style={{ padding: '13px 16px' }}>
        <div>
          <h3 className="card-title">{title}</h3>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
            Peak in window: <span className="mono">{formatTps(peakVal)} {unit}</span>
          </div>
        </div>
        <span
          className="mono"
          style={{
            background: color,
            color: color === '#ff886d' ? '#2c2a2a' : '#ffffff',
            fontWeight: 600,
            fontSize: 12,
            padding: '3px 9px',
            borderRadius: 6,
          }}
        >
          {formatTps(latestVal)} {unit}
        </span>
      </div>
      <div className="card-body" style={{ padding: '12px 14px 10px' }}>
        {safePoints.length === 0 ? (
          <div style={{ height: 160, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
            {emptyHint}
          </div>
        ) : (
          <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
            {ticks.map((t) => {
              const y = padTop + plotH * (1 - t);
              const val = maxVal * t;
              return (
                <g key={t}>
                  <line x1={padLeft} y1={y} x2={padLeft + plotW} y2={y} stroke="#ececec" strokeDasharray="3 3" />
                  <text x={padLeft + plotW + 8} y={y + 3} fontSize="10" fill="#969595" fontFamily="var(--font-mono)">
                    {formatTps(val)}
                  </text>
                </g>
              );
            })}
            <path d={areaPath} fill={color} fillOpacity="0.12" />
            <path d={linePath} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            {coords.length > 0 && (
              <circle
                cx={coords[coords.length - 1].x}
                cy={coords[coords.length - 1].y}
                r="3.5"
                fill={color}
                stroke="#ffffff"
                strokeWidth="1.5"
              />
            )}
          </svg>
        )}
      </div>
    </div>
  );
}
