/**
 * An area chart in BklitUI's conventions (its ParentSize wrapper, d3 scales, light dashed grid, a monotone line over
 * a fill that fades to transparent, a crosshair with a value label), reduced for WanderGrid's New pages like the bar
 * chart (decision 84): no registry packages, no draw-in (decision 8). Built for an activity's profile along its
 * distance, so several charts and a map can share one cursor (`activeIndex`). Pointer, touch and the arrow keys move
 * the cursor; a hidden summary carries the values for screen readers. Colours are rp-* tokens or the text colour.
 */
import { area, curveMonotoneX, line, scaleLinear } from "d3";
import { useId, useMemo, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@/utils/cn";
import { ParentSize } from "./chart-parent-size";

export interface AreaChartProps {
  /** Positions along the x axis (e.g. metres from the start), ascending. */
  x: number[];
  /** One value per position; null leaves a gap. */
  y: (number | null)[];
  /** An rp token name, or "current" to draw in the text colour (on a coloured card). */
  color?: "green" | "rust" | "ink" | "mustard" | "ochre" | "navy" | "sea" | "plum" | "current";
  formatY?: (value: number) => string;
  /** The axis labels, when shorter than the cursor's label (e.g. without a unit). Defaults to formatY. */
  formatTick?: (value: number) => string;
  formatX?: (value: number) => string;
  /** Leaves the extreme 2 % of values out of the y range (pace while stopped would squash the rest). */
  clip?: boolean;
  /** Draws low values at the top (pace: a lower number is faster). */
  invert?: boolean;
  /** Starts the y axis at zero instead of just under the lowest value. */
  zero?: boolean;
  /** The sample the shared cursor is on, or null. */
  activeIndex?: number | null;
  onActiveChange?: (index: number | null) => void;
  /** What the chart is, for assistive technology (also the summary's caption). */
  label: string;
  className?: string;
}

const MARGIN = { top: 26, right: 44, bottom: 22, left: 4 };

const nearest = (xs: number[], value: number): number => {
  let lo = 0, hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= value) lo = mid; else hi = mid;
  }
  return value - xs[lo] <= xs[hi] - value ? lo : hi;
};

const Plot = ({
  x, y, color = "green", formatY = String, formatTick, formatX = String, invert, zero, clip, activeIndex, onActiveChange, width, height,
}: AreaChartProps & { width: number; height: number }) => {
  const tick = formatTick ?? formatY;
  const gradientId = useId().replace(/:/g, "");
  const innerW = Math.max(0, width - MARGIN.left - MARGIN.right);
  const innerH = Math.max(0, height - MARGIN.top - MARGIN.bottom);
  const stroke = color === "current" ? "currentColor" : `rgb(var(--rp-${color}))`;
  const muted = color === "current" ? "currentColor" : "rgb(var(--rp-muted))";
  const grid = color === "current" ? "currentColor" : "rgb(var(--rp-line))";

  const { xScale, yScale, linePath, areaPath, ticks } = useMemo(() => {
    const values = y.filter((v): v is number => v !== null);
    const sorted = clip ? [...values].sort((a, b) => a - b) : values;
    let lo = values.length ? (clip ? sorted[Math.floor(sorted.length * 0.02)] : Math.min(...values)) : 0;
    let hi = values.length ? (clip ? sorted[Math.ceil(sorted.length * 0.98) - 1] : Math.max(...values)) : 1;
    if (zero) lo = Math.min(0, lo);
    if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.08;
    const xs = scaleLinear().domain([x[0] ?? 0, x[x.length - 1] ?? 1]).range([0, innerW]);
    const ys = scaleLinear().domain([zero ? lo : lo - pad, hi + pad]).nice(3).range(invert ? [0, innerH] : [innerH, 0]).clamp(!!clip);
    const pts = x.map((xv, i) => [xv, y[i]] as const);
    const defined = (d: readonly [number, number | null]) => d[1] !== null;
    const linePath = line<readonly [number, number | null]>().defined(defined).x((d) => xs(d[0])).y((d) => ys(d[1] as number)).curve(curveMonotoneX)(pts) || "";
    // The fill runs to the axis edge the eye reads as "less": the bottom, or the top for an inverted chart.
    const base = invert ? 0 : innerH;
    const areaPath = area<readonly [number, number | null]>().defined(defined).x((d) => xs(d[0])).y0(base).y1((d) => ys(d[1] as number)).curve(curveMonotoneX)(pts) || "";
    return { xScale: xs, yScale: ys, linePath, areaPath, ticks: ys.ticks(3) };
  }, [x, y, innerW, innerH, invert, zero, clip]);

  const xTicks = xScale.ticks(Math.max(2, Math.floor(innerW / 90)));
  const active = activeIndex !== null && activeIndex !== undefined && activeIndex >= 0 && activeIndex < x.length ? activeIndex : null;
  const activeValue = active !== null ? y[active] : null;

  const pick = (e: PointerEvent<SVGRectElement>) => {
    if (!onActiveChange || x.length === 0) return;
    const box = e.currentTarget.getBoundingClientRect();
    onActiveChange(nearest(x, xScale.invert(e.clientX - box.left)));
  };

  return (
    <svg width={width} height={height} aria-hidden="true" className="block overflow-visible">
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1={invert ? "1" : "0"} y2={invert ? "0" : "1"}>
          <stop offset="0%" stopColor={stroke} stopOpacity={0.32} />
          <stop offset="100%" stopColor={stroke} stopOpacity={0} />
        </linearGradient>
      </defs>
      <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={0} x2={innerW} y1={yScale(t)} y2={yScale(t)} stroke={grid} strokeOpacity={color === "current" ? 0.18 : 1} strokeWidth={1} strokeDasharray="3 4" />
            <text x={innerW + 6} y={yScale(t)} dy="0.32em" fontSize={11} fill={muted} fillOpacity={color === "current" ? 0.75 : 1} style={{ fontVariantNumeric: "tabular-nums" }}>
              {tick(t)}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} x={xScale(t)} y={innerH + 16} textAnchor="middle" fontSize={11} fill={muted} fillOpacity={color === "current" ? 0.75 : 1} style={{ fontVariantNumeric: "tabular-nums" }}>
            {formatX(t)}
          </text>
        ))}
        <path d={areaPath} fill={`url(#${gradientId})`} />
        <path d={linePath} fill="none" stroke={stroke} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {active !== null ? (
          <g>
            <line x1={xScale(x[active])} x2={xScale(x[active])} y1={-8} y2={innerH} stroke={stroke} strokeOpacity={0.5} strokeWidth={1} />
            {activeValue !== null ? (
              <>
                <circle cx={xScale(x[active])} cy={yScale(activeValue)} r={4.5} fill={stroke} stroke={color === "current" ? "none" : "rgb(var(--rp-surface))"} strokeWidth={2} />
                <text
                  x={Math.min(Math.max(xScale(x[active]), 36), innerW - 36)}
                  y={-12}
                  textAnchor="middle"
                  fontSize={12}
                  fontWeight={600}
                  fill={color === "current" ? "currentColor" : "rgb(var(--rp-ink))"}
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {formatY(activeValue)} · {formatX(x[active])}
                </text>
              </>
            ) : null}
          </g>
        ) : null}
        {onActiveChange ? (
          <rect
            x={0}
            y={0}
            width={innerW}
            height={innerH}
            fill="transparent"
            style={{ touchAction: "pan-y", cursor: "crosshair" }}
            onPointerMove={pick}
            onPointerDown={pick}
            onPointerLeave={(e) => { if (e.pointerType === "mouse") onActiveChange(null); }}
          />
        ) : null}
      </g>
    </svg>
  );
};

export function AreaChart(props: AreaChartProps) {
  const { x, y, label, className, activeIndex, onActiveChange, formatY = String, formatX = String } = props;
  const values = y.filter((v): v is number => v !== null);
  const summary = values.length
    ? `${label}: from ${formatY(Math.min(...values))} to ${formatY(Math.max(...values))} over ${formatX(x[x.length - 1] ?? 0)}.`
    : `${label}: no data.`;
  const current = activeIndex !== null && activeIndex !== undefined ? y[activeIndex] : null;

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (!onActiveChange || x.length === 0) return;
    const step = Math.max(1, Math.round(x.length / 50));
    const at = activeIndex ?? -1;
    let next: number | null | undefined;
    if (e.key === "ArrowRight") next = Math.min(x.length - 1, at < 0 ? 0 : at + step);
    else if (e.key === "ArrowLeft") next = Math.max(0, at < 0 ? x.length - 1 : at - step);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = x.length - 1;
    else if (e.key === "Escape" && at >= 0) next = null;
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    onActiveChange(next);
  };

  return (
    <figure
      className={cn("m-0 rounded-rp-inset outline-none focus-visible:ring-2 focus-visible:ring-current", className)}
      aria-label={summary}
      tabIndex={onActiveChange ? 0 : undefined}
      onKeyDown={onKey}
    >
      <ParentSize className="h-full min-h-32">{({ width, height }) => (width > 0 && height > 0 ? <Plot {...props} width={width} height={height} /> : null)}</ParentSize>
      <figcaption className="sr-only" aria-live="polite">
        {current !== null && current !== undefined && activeIndex !== null && activeIndex !== undefined ? `${formatY(current)} at ${formatX(x[activeIndex])}` : ""}
      </figcaption>
    </figure>
  );
}
