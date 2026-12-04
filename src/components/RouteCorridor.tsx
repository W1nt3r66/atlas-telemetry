"use client";

import React, { useRef, useState, useEffect, useMemo } from "react";
import { Navigation, MapPin, Compass, Route, Mountain } from "lucide-react";
import { useDashboardTheme } from "@/hooks/useDashboardTheme";

export interface CorridorCoords {
  lat: number;
  lon: number;
}

export interface CorridorTollPin {
  location_id: string;
  plaza_name: string;
  highway?: string;
  lat: number;
  lon: number;
  tripFare: number;
}

interface RouteCorridorProps {
  originLabel: string;
  destLabel: string;
  originCoords: CorridorCoords | null;
  destCoords: CorridorCoords | null;
  routeLine: CorridorCoords[];
  totalDistanceKm: number;
  durationLabel?: string;
  roundTrip?: boolean;
  tolls?: CorridorTollPin[];
  isPinningToll?: boolean;
  onCancelPinToll?: () => void;
  onPinCoordsFromVector?: (coords: CorridorCoords) => void;
}

function formatLatLon(lat: number, lon: number): string {
  const ns = lat >= 0 ? "N" : "S";
  const ew = lon >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(4)}° ${ns}, ${Math.abs(lon).toFixed(4)}° ${ew}`;
}

function computeBearingDeg(a: CorridorCoords, b: CorridorCoords): number {
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function bearingToCardinal(deg: number): string {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return dirs[Math.round(deg / 45) % 8];
}

function straightLineKm(a: CorridorCoords, b: CorridorCoords): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export default function RouteCorridor({
  originLabel,
  destLabel,
  originCoords,
  destCoords,
  routeLine,
  totalDistanceKm,
  durationLabel,
  roundTrip = false,
  tolls = [],
  isPinningToll = false,
  onCancelPinToll,
  onPinCoordsFromVector,
}: RouteCorridorProps) {
  const { enhancedTheme } = useDashboardTheme();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [selectedTollId, setSelectedTollId] = useState<string | null>(null);
  const [elevations, setElevations] = useState<number[]>([]);

  const svgW = 560;
  const svgH = 212;
  const padX = 52;
  const padTop = 42;
  const seaLevelY = svgH - 28;
  const elevSpanHeight = seaLevelY - padTop;

  const startCoord =
    routeLine.length >= 2 ? routeLine[0] : originCoords || null;
  const endCoord =
    routeLine.length >= 2 ? routeLine[routeLine.length - 1] : destCoords || null;

  const palette = useMemo(
    () =>
      enhancedTheme
        ? {
            startPin: "#0e84eb",
            endPin: "#f59e0b",
            endLabel: "#f59e0b",
            returnLine: "#f59e0b",
            topoText: "text-emerald-600 dark:text-emerald-400",
            gradStart: "#0e84eb",
            gradMid: "#6366f1",
            gradEnd: "#f59e0b",
            fillTop: "#6366f1",
            fillTopOpacity: 0.24,
            fillMid: "#0e84eb",
            fillMidOpacity: 0.11,
            seaLine: "#0284c7",
          }
        : {
            startPin: "#025cbc",
            endPin: "#3898ec",
            endLabel: "#3898ec",
            returnLine: "#7cc0f8",
            topoText: "text-[#025cbc] dark:text-[#60a5fa]",
            gradStart: "#025cbc",
            gradMid: "#0e84eb",
            gradEnd: "#3898ec",
            fillTop: "#0e84eb",
            fillTopOpacity: 0.16,
            fillMid: "#3898ec",
            fillMidOpacity: 0.08,
            seaLine: "#025cbc",
          },
    [enhancedTheme],
  );

  const sampledLine = useMemo(() => {
    if (routeLine.length < 2) {
      return startCoord && endCoord ? [startCoord, endCoord] : [];
    }
    const maxPts = 36;
    if (routeLine.length <= maxPts) return routeLine;
    const step = (routeLine.length - 1) / (maxPts - 1);
    const out: CorridorCoords[] = [];
    for (let i = 0; i < maxPts; i++) {
      out.push(routeLine[Math.round(i * step)]);
    }
    return out;
  }, [routeLine, startCoord, endCoord]);

  useEffect(() => {
    if (sampledLine.length < 2) {
      setElevations([]);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    const fetchElevations = async () => {
      try {
        const lats = sampledLine.map((p) => p.lat.toFixed(4)).join(",");
        const lons = sampledLine.map((p) => p.lon.toFixed(4)).join(",");
        const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`;
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) return;
        const data = await res.json();
        if (
          !cancelled &&
          Array.isArray(data?.elevation) &&
          data.elevation.length === sampledLine.length
        ) {
          setElevations(
            data.elevation.map((val: unknown) =>
              typeof val === "number" && Number.isFinite(val) ? val : 0,
            ),
          );
        }
      } catch {
        // Ignore network or abort errors
      }
    };

    void fetchElevations();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [sampledLine]);

  const seaLevelProfile = useMemo(() => {
    if (elevations.length < 2 || sampledLine.length < 2) return null;

    const maxElev = Math.max(50, ...elevations);
    const minElev = Math.min(0, ...elevations);
    const scaleRange = Math.max(50, maxElev - minElev);

    const elevToY = (m: number) =>
      seaLevelY - ((m - minElev) / scaleRange) * elevSpanHeight;

    const zeroSeaY = elevToY(0);

    const pts = sampledLine.map((pt, idx) => {
      const m = elevations[idx] ?? 0;
      const x =
        sampledLine.length === 1
          ? svgW / 2
          : padX + (idx / (sampledLine.length - 1)) * (svgW - padX * 2);
      const y = elevToY(m);
      return { x, y, m, lat: pt.lat, lon: pt.lon };
    });

    const lineD = pts
      .map(
        (p, idx) =>
          `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`,
      )
      .join(" ");

    const areaPoints = [
      ...pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`),
      `${pts[pts.length - 1].x.toFixed(1)},${zeroSeaY.toFixed(1)}`,
      `${pts[0].x.toFixed(1)},${zeroSeaY.toFixed(1)}`,
    ].join(" ");

    const returnLineD = roundTrip
      ? [...pts]
          .reverse()
          .map((p, idx) => ({
            x: p.x,
            y: p.y + (idx === 0 || idx === pts.length - 1 ? 0 : 4.5),
          }))
          .map(
            (p, idx) =>
              `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`,
          )
          .join(" ")
      : "";

    const tollPins = tolls.map((t) => {
      let nearestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < sampledLine.length; i++) {
        const d = straightLineKm(
          { lat: t.lat, lon: t.lon },
          sampledLine[i],
        );
        if (d < bestDist) {
          bestDist = d;
          nearestIdx = i;
        }
      }
      const anchor = pts[nearestIdx] || pts[0];
      return {
        ...t,
        x: anchor.x,
        y: anchor.y,
        elevM: Math.round(anchor.m),
      };
    });

    let gainM = 0;
    let lossM = 0;
    for (let i = 1; i < elevations.length; i++) {
      const diff = elevations[i] - elevations[i - 1];
      if (diff > 0) gainM += diff;
      else lossM += Math.abs(diff);
    }

    const startPt = pts[0];
    const endPt = pts[pts.length - 1];
    const startElev = Math.round(startPt.m);
    const endElev = Math.round(endPt.m);

    // Place start badge cleanly to the right/above without colliding with neighbor points
    const nextPt = pts[1] || startPt;
    const startBadgeX =
      nextPt.y < startPt.y - 10 ? startPt.x + 22 : startPt.x;
    const startBadgeY = Math.max(
      26,
      nextPt.y < startPt.y - 10 ? startPt.y - 4 : startPt.y - 16,
    );

    // Place end badge cleanly above or to the left if near the bottom-right edge
    const prevPt = pts[pts.length - 2] || endPt;
    const endBadgeX =
      prevPt.y < endPt.y - 10 ? Math.min(svgW - 68, endPt.x - 24) : Math.min(svgW - 34, endPt.x);
    const endBadgeY = Math.max(26, endPt.y - 18);

    return {
      pts,
      lineD,
      returnLineD,
      areaPoints,
      zeroSeaY,
      startPt,
      endPt,
      startBadgeX,
      startBadgeY,
      endBadgeX,
      endBadgeY,
      tollPins,
      startElev,
      endElev,
      peakElev: Math.round(Math.max(...elevations)),
      gainM: Math.round(gainM),
      lossM: Math.round(lossM),
    };
  }, [elevations, sampledLine, roundTrip, tolls, elevSpanHeight, seaLevelY]);

  const activeToll =
    seaLevelProfile?.tollPins.find((t) => t.location_id === selectedTollId) ||
    null;

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!isPinningToll || !onPinCoordsFromVector || !svgRef.current) return;
    if (sampledLine.length === 0) {
      onPinCoordsFromVector({ lat: 22.0667, lon: 87.9258 });
      return;
    }
    const rect = svgRef.current.getBoundingClientRect();
    const viewX = ((e.clientX - rect.left) / rect.width) * svgW;
    const clampedX = Math.max(padX, Math.min(svgW - padX, viewX));
    const ratio = (clampedX - padX) / Math.max(1, svgW - padX * 2);
    const idx = Math.min(
      sampledLine.length - 1,
      Math.max(0, Math.round(ratio * (sampledLine.length - 1))),
    );
    onPinCoordsFromVector(sampledLine[idx]);
  };

  const headingText =
    startCoord && endCoord
      ? `${bearingToCardinal(computeBearingDeg(startCoord, endCoord))} (${Math.round(
          computeBearingDeg(startCoord, endCoord),
        )}°)`
      : "—";

  const directKm =
    startCoord && endCoord
      ? straightLineKm(startCoord, endCoord) * (roundTrip ? 2 : 1)
      : 0;

  return (
    <div className="funky-card p-5 space-y-3">
      <div className="flex items-center justify-between gap-2 text-xs font-extrabold">
        <span className="flex items-center gap-1.5">
          <Compass className="w-4 h-4 text-[#025cbc] dark:text-[#3898ec]" />
          Route Vector Corridor
        </span>
        <span className="px-2.5 py-0.5 rounded-full bg-[var(--accent-secondary)] border border-[var(--border-color)] tabular-nums">
          {roundTrip ? "Round-Trip" : "One-Way"} • {totalDistanceKm.toFixed(1)}{" "}
          km
          {durationLabel ? ` • ${durationLabel}` : ""}
        </span>
      </div>

      <div
        className={`relative w-full rounded-2xl overflow-hidden border bg-[var(--accent-secondary)]/55 ${
          isPinningToll
            ? "border-2 border-rose-500 ring-2 ring-rose-500/30"
            : "border-[var(--border-color)]"
        }`}
      >
        {isPinningToll && (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-rose-600 text-white text-[11px] font-black">
            <span className="truncate">
              Tap along the elevation corridor to drop toll pin
            </span>
            {onCancelPinToll && (
              <button
                type="button"
                onClick={onCancelPinToll}
                className="px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-extrabold cursor-pointer shrink-0"
              >
                Cancel
              </button>
            )}
          </div>
        )}

        <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-popover)]/45 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-3 flex-wrap font-extrabold text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1 text-[var(--text-main)]">
              <Route className="w-3.5 h-3.5 text-[#025cbc] dark:text-[#60a5fa]" />
              Heading: {headingText}
            </span>
            {directKm > 0 && (
              <span className="tabular-nums">
                Direct: {directKm.toFixed(0)} km
              </span>
            )}
            {seaLevelProfile && (
              <span
                className={`inline-flex items-center gap-1 tabular-nums ${palette.topoText}`}
              >
                <Mountain className="w-3.5 h-3.5" />
                {seaLevelProfile.startElev}m → {seaLevelProfile.endElev}m ASL
              </span>
            )}
          </div>
          <span className="tabular-nums font-extrabold text-[var(--text-muted)]">
            Tolls: {tolls.length}
          </span>
        </div>

        <div className="p-3 sm:p-4">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${svgW} ${svgH}`}
            onClick={handleSvgClick}
            className={`w-full h-44 sm:h-52 overflow-visible ${
              isPinningToll ? "cursor-crosshair" : ""
            }`}
          >
            <defs>
              <linearGradient
                id="corridorVectorGrad"
                x1="0%"
                y1="0%"
                x2="100%"
                y2="0%"
              >
                <stop offset="0%" stopColor={palette.gradStart} />
                <stop offset="50%" stopColor={palette.gradMid} />
                <stop offset="100%" stopColor={palette.gradEnd} />
              </linearGradient>
              <linearGradient
                id="seaLevelElevationFill"
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="0%"
                  stopColor={palette.fillTop}
                  stopOpacity={palette.fillTopOpacity}
                />
                <stop
                  offset="65%"
                  stopColor={palette.fillMid}
                  stopOpacity={palette.fillMidOpacity}
                />
                <stop offset="100%" stopColor={palette.seaLine} stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {seaLevelProfile ? (
              <>
                <polygon
                  points={seaLevelProfile.areaPoints}
                  fill="url(#seaLevelElevationFill)"
                />

                {/* Sea-level (0m ASL) baseline */}
                <line
                  x1={padX - 10}
                  y1={seaLevelProfile.zeroSeaY}
                  x2={svgW - padX + 10}
                  y2={seaLevelProfile.zeroSeaY}
                  stroke={palette.seaLine}
                  strokeOpacity="0.45"
                  strokeDasharray="4 4"
                  strokeWidth="1.2"
                />
                <text
                  x={padX - 8}
                  y={seaLevelProfile.zeroSeaY + 12}
                  textAnchor="start"
                  fontSize="7.5"
                  fontWeight="800"
                  fill={palette.seaLine}
                  fillOpacity="0.85"
                >
                  SEA LEVEL (0m)
                </text>

                <text
                  x={padX}
                  y={14}
                  fontSize="8"
                  fontWeight="800"
                  fill="currentColor"
                  fillOpacity="0.6"
                >
                  Peak: {seaLevelProfile.peakElev}m ASL
                </text>
                <text
                  x={svgW - padX}
                  y={14}
                  textAnchor="end"
                  fontSize="8"
                  fontWeight="800"
                  fill="currentColor"
                  fillOpacity="0.6"
                >
                  +{seaLevelProfile.gainM}m / -{seaLevelProfile.lossM}m
                </text>

                {seaLevelProfile.returnLineD && (
                  <path
                    d={seaLevelProfile.returnLineD}
                    fill="none"
                    stroke={palette.returnLine}
                    strokeWidth="2.4"
                    strokeDasharray="5 5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                <path
                  d={seaLevelProfile.lineD}
                  fill="none"
                  stroke={
                    enhancedTheme ? "url(#corridorVectorGrad)" : palette.startPin
                  }
                  strokeWidth={enhancedTheme ? "3.5" : "2.8"}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {seaLevelProfile.tollPins.map((t) => {
                  const isSelected = t.location_id === selectedTollId;
                  return (
                    <g
                      key={t.location_id}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedTollId((prev) =>
                          prev === t.location_id ? null : t.location_id,
                        );
                      }}
                      className="cursor-pointer"
                    >
                      <circle
                        cx={t.x}
                        cy={t.y}
                        r={isSelected ? "10" : "7.5"}
                        fill="#ef4444"
                        fillOpacity={isSelected ? "0.32" : "0.2"}
                      />
                      <circle
                        cx={t.x}
                        cy={t.y}
                        r="4.2"
                        fill="#ef4444"
                        stroke="#ffffff"
                        strokeWidth="1.6"
                      />
                    </g>
                  );
                })}

                {/* Start Pin + Pill-Backed Elevation Badge */}
                <g>
                  <circle
                    cx={seaLevelProfile.startPt.x}
                    cy={seaLevelProfile.startPt.y}
                    r="9.5"
                    fill={palette.startPin}
                    fillOpacity="0.22"
                  />
                  <circle
                    cx={seaLevelProfile.startPt.x}
                    cy={seaLevelProfile.startPt.y}
                    r="5.5"
                    fill={palette.startPin}
                    stroke="#ffffff"
                    strokeWidth="2"
                  />
                  <rect
                    x={seaLevelProfile.startBadgeX - 16}
                    y={seaLevelProfile.startBadgeY - 9}
                    width="32"
                    height="13"
                    rx="6.5"
                    fill="var(--bg-popover)"
                    stroke={palette.startPin}
                    strokeOpacity="0.45"
                    strokeWidth="1"
                  />
                  <text
                    x={seaLevelProfile.startBadgeX}
                    y={seaLevelProfile.startBadgeY}
                    textAnchor="middle"
                    fontSize="8"
                    fontWeight="900"
                    fill={palette.startPin}
                  >
                    {seaLevelProfile.startElev}m
                  </text>
                </g>

                {/* End Pin + Pill-Backed Elevation Badge */}
                <g>
                  <circle
                    cx={seaLevelProfile.endPt.x}
                    cy={seaLevelProfile.endPt.y}
                    r="9.5"
                    fill={palette.endPin}
                    fillOpacity="0.24"
                  />
                  <circle
                    cx={seaLevelProfile.endPt.x}
                    cy={seaLevelProfile.endPt.y}
                    r="5.5"
                    fill={palette.endPin}
                    stroke="#ffffff"
                    strokeWidth="2"
                  />
                  <rect
                    x={seaLevelProfile.endBadgeX - 16}
                    y={seaLevelProfile.endBadgeY - 9}
                    width="32"
                    height="13"
                    rx="6.5"
                    fill="var(--bg-popover)"
                    stroke={palette.endLabel}
                    strokeOpacity="0.45"
                    strokeWidth="1"
                  />
                  <text
                    x={seaLevelProfile.endBadgeX}
                    y={seaLevelProfile.endBadgeY}
                    textAnchor="middle"
                    fontSize="8"
                    fontWeight="900"
                    fill={palette.endLabel}
                  >
                    {seaLevelProfile.endElev}m
                  </text>
                </g>
              </>
            ) : (
              <>
                <line
                  x1={padX - 10}
                  y1={seaLevelY}
                  x2={svgW - padX + 10}
                  y2={seaLevelY}
                  stroke={palette.seaLine}
                  strokeOpacity="0.4"
                  strokeDasharray="4 4"
                  strokeWidth="1.2"
                />
                <text
                  x={svgW / 2}
                  y={svgH / 2}
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="700"
                  fill="currentColor"
                  fillOpacity="0.55"
                >
                  {originCoords && destCoords
                    ? "Loading sea-level elevation profile..."
                    : "Select start & destination and calculate trip to draw corridor"}
                </text>
              </>
            )}
          </svg>

          {activeToll && (
            <div className="mt-2 px-3 py-2 rounded-xl bg-rose-500/12 border border-rose-500/35 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="font-black truncate">{activeToll.plaza_name}</div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  {activeToll.highway ? `${activeToll.highway} • ` : ""}
                  {activeToll.elevM}m ASL •{" "}
                  {formatLatLon(activeToll.lat, activeToll.lon)}
                </div>
              </div>
              <span className="font-black tabular-nums text-rose-600 dark:text-rose-300 shrink-0">
                ₹{Math.round(activeToll.tripFare).toLocaleString()}
              </span>
            </div>
          )}

          <div className="mt-2 pt-2.5 border-t border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div className="flex items-start gap-2 min-w-0">
              <Navigation
                className="w-3.5 h-3.5 mt-0.5 shrink-0"
                style={{ color: palette.startPin }}
              />
              <div className="min-w-0">
                <div className="font-black truncate">
                  {originLabel.trim() ? originLabel.split(",")[0] : "Origin"}
                  {seaLevelProfile ? ` (${seaLevelProfile.startElev}m)` : ""}
                </div>
                <div className="text-[10px] font-mono text-[var(--text-muted)] tabular-nums">
                  {startCoord
                    ? formatLatLon(startCoord.lat, startCoord.lon)
                    : "Awaiting coordinates"}
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2 min-w-0 sm:justify-end sm:text-right">
              <MapPin
                className="w-3.5 h-3.5 mt-0.5 shrink-0 sm:order-2"
                style={{ color: palette.endPin }}
              />
              <div className="min-w-0 sm:order-1">
                <div className="font-black truncate">
                  {destLabel.trim() ? destLabel.split(",")[0] : "Destination"}
                  {seaLevelProfile ? ` (${seaLevelProfile.endElev}m)` : ""}
                </div>
                <div className="text-[10px] font-mono text-[var(--text-muted)] tabular-nums">
                  {endCoord
                    ? formatLatLon(endCoord.lat, endCoord.lon)
                    : "Awaiting coordinates"}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="flex justify-between text-[11px] font-extrabold text-[var(--text-muted)]">
        <span>START: {originLabel.trim() ? originLabel.split(",")[0] : "—"}</span>
        <span>
          END: {destLabel.trim() ? destLabel.split(",")[0] : "—"}
        </span>
      </div>
    </div>
  );
}