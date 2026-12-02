import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Stack, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';

/**
 * Gráficos livianos en SVG (sin librerías) para el Panel SRV.
 * Paleta categórica validada contra las superficies de la app (#ffffff y #0d0d0d): azul y naranja,
 * en ese orden fijo. Líneas de 2px, columnas de hasta 24px con punta redondeada, grilla de 1px,
 * tooltip al pasar el mouse y leyenda cuando hay más de una serie.
 */

const SERIES = {
  light: ['#257de0', '#f47230'],
  dark: ['#338ced', '#e76624'],
};

const useInk = () => {
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';
  return {
    series: SERIES[dark ? 'dark' : 'light'],
    surface: theme.palette.background.paper,
    text: theme.palette.text.primary,
    text2: theme.palette.text.secondary,
    grid: dark ? '#262626' : '#e7e7e7',
    axis: dark ? '#474747' : '#c2c2c2',
  };
};

/** Ancho disponible del contenedor (los gráficos se adaptan a la pantalla). */
const useWidth = () => {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
};

/** Marcas redondas del eje Y: 0, 5, 10… o 0, 1.000, 2.000… */
const niceTicks = (max, count = 4, integer = false) => {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  // Conteos (personas, cambios): sin marcas con decimales.
  if (integer) step = Math.max(1, Math.ceil(step));
  const top = Math.ceil(max / step) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => +(i * step).toFixed(6));
};

const compact = (n) => (Math.abs(n) >= 10000 ? new Intl.NumberFormat('es-AR', { notation: 'compact', maximumFractionDigits: 1 }).format(n) : n.toLocaleString('es-AR'));

const Legend = ({ items }) => (
  <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
    {items.map((s) => (
      <Stack key={s.label} direction="row" spacing={0.75} alignItems="center">
        <Box sx={{ width: 14, height: 3, borderRadius: 2, bgcolor: s.color }} />
        <Typography variant="caption" color="text.secondary">
          {s.label}
        </Typography>
      </Stack>
    ))}
  </Stack>
);

const Tooltip = ({ x, y, width, children }) => {
  const ink = useInk();
  const left = Math.min(Math.max(x + 12, 0), width - 180);
  return (
    <Box
      sx={{
        position: 'absolute',
        left,
        top: Math.max(y - 10, 0),
        pointerEvents: 'none',
        bgcolor: 'background.paper',
        border: 1,
        borderColor: 'divider',
        borderRadius: 1.5,
        px: 1.25,
        py: 0.75,
        boxShadow: 3,
        minWidth: 140,
        zIndex: 2,
        color: ink.text,
      }}
    >
      {children}
    </Box>
  );
};

const TipRow = ({ color, label, value }) => (
  <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
    <Stack direction="row" spacing={0.75} alignItems="center">
      {color && <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: color }} />}
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
    </Stack>
    <Typography variant="caption" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
      {value}
    </Typography>
  </Stack>
);

const PAD = { top: 12, right: 44, bottom: 26, left: 40 };

/**
 * Líneas (una o dos series en la misma escala). `series`: [{ key, label }]. Etiqueta el último valor de
 * cada serie y muestra una cruz con tooltip al pasar el mouse.
 */
export const LineChart = ({ data, series, xKey, formatX = (v) => v, formatTip = (v) => v, height = 220, ariaLabel }) => {
  const ink = useInk();
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const colored = series.map((s, i) => ({ ...s, color: ink.series[i] }));
  const max = Math.max(1, ...data.flatMap((d) => series.map((s) => Number(d[s.key]) || 0)));
  const ticks = niceTicks(max, 4, true);
  const top = ticks[ticks.length - 1];
  const empty = data.every((d) => series.every((s) => !Number(d[s.key])));
  const w = Math.max(width, 280);
  const iw = w - PAD.left - PAD.right;
  const ih = height - PAD.top - PAD.bottom;
  const x = (i) => PAD.left + (data.length <= 1 ? iw / 2 : (i / (data.length - 1)) * iw);
  const y = (v) => PAD.top + ih - (v / top) * ih;
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(iw / 70))));

  const onMove = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - box.left;
    const i = Math.round(((px - PAD.left) / iw) * (data.length - 1));
    setHover(i >= 0 && i < data.length ? i : null);
  };

  return (
    <Box ref={ref} sx={{ position: 'relative', width: '100%' }}>
      {series.length > 1 && <Legend items={colored} />}
      {width > 0 && (
        <svg width={w} height={height} role="img" aria-label={ariaLabel} onMouseMove={onMove} onMouseLeave={() => setHover(null)} style={{ display: 'block' }}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={w - PAD.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? ink.axis : ink.grid} strokeWidth={1} />
              <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill={ink.text2} style={{ fontVariantNumeric: 'tabular-nums' }}>
                {compact(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) =>
            // Cada tanto una fecha, y siempre la última (sin pisarse con la anterior).
            (i % labelEvery === 0 && data.length - 1 - i >= labelEvery * 0.6) || i === data.length - 1 ? (
              <text key={d[xKey]} x={x(i)} y={height - 8} textAnchor="middle" fontSize={11} fill={ink.text2}>
                {formatX(d[xKey])}
              </text>
            ) : null,
          )}
          {colored.map((s) => {
            const path = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(Number(d[s.key]) || 0).toFixed(1)}`).join('');
            const last = data[data.length - 1];
            const lv = Number(last?.[s.key]) || 0;
            return (
              <g key={s.key}>
                <path d={`${path}L${x(data.length - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill={s.color} opacity={0.08} />
                <path d={path} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {last && (
                  <>
                    <circle cx={x(data.length - 1)} cy={y(lv)} r={4} fill={s.color} stroke={ink.surface} strokeWidth={2} />
                    <text x={x(data.length - 1) + 8} y={y(lv)} dy="0.32em" fontSize={11} fontWeight={700} fill={ink.text}>
                      {compact(lv)}
                    </text>
                  </>
                )}
              </g>
            );
          })}
          {hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + ih} stroke={ink.axis} strokeWidth={1} />
              {colored.map((s) => (
                <circle key={s.key} cx={x(hover)} cy={y(Number(data[hover][s.key]) || 0)} r={4} fill={s.color} stroke={ink.surface} strokeWidth={2} />
              ))}
            </g>
          )}
        </svg>
      )}
      {empty && width > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ position: 'absolute', left: 0, right: 0, top: '45%', textAlign: 'center', pointerEvents: 'none' }}>
          Sin actividad en el período.
        </Typography>
      )}
      {hover !== null && data[hover] && (
        <Tooltip x={x(hover)} y={PAD.top + (series.length > 1 ? 28 : 0)} width={w}>
          <Typography variant="caption" sx={{ fontWeight: 700, display: 'block', mb: 0.25 }}>
            {formatTip(data[hover][xKey])}
          </Typography>
          {colored.map((s) => (
            <TipRow key={s.key} color={s.color} label={s.label} value={(Number(data[hover][s.key]) || 0).toLocaleString('es-AR')} />
          ))}
        </Tooltip>
      )}
    </Box>
  );
};

/** Columnas de una serie (por ejemplo, cobrado por mes). Etiqueta el máximo y el último; el resto, en el tooltip. */
export const ColumnChart = ({ data, xKey, yKey, formatX = (v) => v, formatY = (v) => compact(v), formatTip, height = 220, ariaLabel }) => {
  const ink = useInk();
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const values = data.map((d) => Number(d[yKey]) || 0);
  const max = Math.max(1, ...values);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const w = Math.max(width, 280);
  const pad = { ...PAD, left: 56, right: 12 };
  const iw = w - pad.left - pad.right;
  const ih = height - pad.top - pad.bottom;
  const band = iw / Math.max(1, data.length);
  const bw = Math.min(24, band * 0.6);
  const y = (v) => pad.top + ih - (v / top) * ih;
  const maxIdx = values.indexOf(Math.max(...values));
  const labeled = new Set([maxIdx, data.length - 1].filter((i) => values[i] > 0));

  return (
    <Box ref={ref} sx={{ position: 'relative', width: '100%' }}>
      {width > 0 && (
        <svg width={w} height={height} role="img" aria-label={ariaLabel} style={{ display: 'block' }} onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={w - pad.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? ink.axis : ink.grid} strokeWidth={1} />
              <text x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill={ink.text2} style={{ fontVariantNumeric: 'tabular-nums' }}>
                {formatY(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const v = values[i];
            const cx = pad.left + band * i + band / 2;
            const h = Math.max(0, y(0) - y(v));
            const r = Math.min(4, h, bw / 2);
            const x0 = cx - bw / 2;
            const yTop = y(v);
            // Punta redondeada arriba, base cuadrada sobre el eje.
            const path = h > 0 ? `M${x0},${y(0)}V${yTop + r}Q${x0},${yTop} ${x0 + r},${yTop}H${x0 + bw - r}Q${x0 + bw},${yTop} ${x0 + bw},${yTop + r}V${y(0)}Z` : '';
            return (
              <g key={d[xKey]} onMouseEnter={() => setHover(i)}>
                <rect x={pad.left + band * i} y={pad.top} width={band} height={ih} fill="transparent" />
                {path && <path d={path} fill={ink.series[0]} opacity={hover === null || hover === i ? 1 : 0.55} />}
                {labeled.has(i) && (
                  <text x={cx} y={yTop - 6} textAnchor="middle" fontSize={11} fontWeight={700} fill={ink.text}>
                    {formatY(v)}
                  </text>
                )}
                <text x={cx} y={height - 8} textAnchor="middle" fontSize={11} fill={ink.text2}>
                  {formatX(d[xKey])}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && data[hover] && (
        <Tooltip x={pad.left + band * hover + band / 2} y={pad.top} width={w}>
          {formatTip ? formatTip(data[hover]) : <TipRow label={formatX(data[hover][xKey])} value={formatY(values[hover])} />}
        </Tooltip>
      )}
    </Box>
  );
};

/** Barras horizontales de una serie, ordenadas (por ejemplo, uso por módulo). Valor en la punta. */
export const BarList = ({ data, format = (v) => v.toLocaleString('es-AR'), emptyText = 'Sin datos en el período.' }) => {
  const ink = useInk();
  const max = useMemo(() => Math.max(1, ...data.map((d) => d.value)), [data]);
  if (!data.length) {
    return (
      <Typography variant="body2" color="text.secondary">
        {emptyText}
      </Typography>
    );
  }
  return (
    <Stack spacing={1.25}>
      {data.map((d) => (
        <Box key={d.label} title={`${d.label}: ${format(d.value)}`}>
          <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.25 }}>
            <Typography variant="body2">{d.label}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
              {format(d.value)}
            </Typography>
          </Stack>
          <Box sx={{ height: 8, borderRadius: 4, bgcolor: ink.grid, overflow: 'hidden' }}>
            <Box sx={{ width: `${(d.value / max) * 100}%`, height: '100%', borderRadius: 4, bgcolor: ink.series[0] }} />
          </Box>
        </Box>
      ))}
    </Stack>
  );
};
