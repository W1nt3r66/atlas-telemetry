"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import { useApp, LogEntry, Vehicle } from "@/context/AppContext";
import {
  calculateMaintenanceStatus,
  useLiveWashWeather,
} from "@/lib/maintenance";
import VehicleAvatar from "@/components/VehicleAvatar";
import { useDashboardTheme } from "@/hooks/useDashboardTheme";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Droplets,
  Wrench,
  Sparkles,
  CheckCircle2,
  LogIn,
  ArrowUpRight,
  ChevronDown,
  Fuel,
  Trash2,
  X,
  ShieldAlert,
  FileText,
  Gauge,
  Cloud,
  CloudRain,
  Sun,
  Fingerprint,
  KeyRound,
} from "lucide-react";

type ClusterLiveryId =
  | "default"
  | "ferrari"
  | "mercedes"
  | "redbull"
  | "mclaren"
  | "astonmartin";

type TelltaleIconComponent = React.ComponentType<{ className?: string }>;

interface TelltaleIndicator {
  key: string;
  label: string;
  severity: "amber" | "red";
  icon: TelltaleIconComponent;
  angleDeg: number;
  radius?: number;
}

const LIVERY_STORAGE_KEY = "atlas_f1_team_theme";
const VALID_LIVERIES: ClusterLiveryId[] = [
  "default",
  "ferrari",
  "mercedes",
  "redbull",
  "mclaren",
  "astonmartin",
];

const PREVIEW_CLUSTER_TELLTALES = false;

function ExhaustSystemIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="1 5 22 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.0"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M2 14h3" vectorEffect="non-scaling-stroke" />
      <rect
        x="5"
        y="11"
        width="9"
        height="6"
        rx="1.2"
        vectorEffect="non-scaling-stroke"
      />
      <path d="M14 14h3.5l2.5 2.5" vectorEffect="non-scaling-stroke" />
      <path
        d="M18.5 9.5a2.2 2.2 0 0 1 2.2 2.2"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d="M20.5 7a4 4 0 0 1 2.2 3.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function EngineOilCanIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.0"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M8 8h4" vectorEffect="non-scaling-stroke" />
      <path d="M10 8v2" vectorEffect="non-scaling-stroke" />
      <path d="M5 11H2.5v3L5 15" vectorEffect="non-scaling-stroke" />
      <path
        d="M5 10h8l2.5 2 4.5-1.5-2.5 5.5H6.5L5 10Z"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d="M20.5 17.5c0 1.1-.8 2-1.5 2s-1.5-.9-1.5-2c0-.8 1.5-2.5 1.5-2.5s1.5 1.7 1.5 2.5Z"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function getLiveryNeedleColor(
  livery: ClusterLiveryId,
  enhancedTheme: boolean,
): string {
  switch (livery) {
    case "ferrari":
      return "#ef4444";
    case "mercedes":
      return "#00d2be";
    case "redbull":
      return "#3b82f6";
    case "mclaren":
      return "#ff8000";
    case "astonmartin":
      return "#10b981";
    case "default":
    default:
      return enhancedTheme ? "#ef4444" : "#025cbc";
  }
}

const TELEMETRY_DOT: Record<LogEntry["type"], string> = {
  fuel: "#0e84eb",
  expense: "#6366f1",
  service: "#10b981",
  wash: "#f59e0b",
};

function getInsertionOrderRank(log: LogEntry): number {
  const rawCreated = (log as LogEntry & { created_at?: string | null })
    .created_at;
  if (rawCreated) {
    const ts = Date.parse(rawCreated);
    if (!Number.isNaN(ts) && ts > 0) return ts;
  }
  const idStr = String(log.id || "");
  const idMatch = idStr.match(/(\d{10,})/);
  if (idMatch) {
    const idTs = Number(idMatch[1]);
    if (!Number.isNaN(idTs) && idTs > 0) return idTs;
  }
  return 0;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
) {
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, endAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? "0" : "1";
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function getLocalDateString(daysOffset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function getMonthPrefix(monthOffset = 0): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + monthOffset);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${yyyy}-${mm}`;
}

function getRenewalCountdown(dateStr?: string) {
  if (!dateStr) return null;
  const target = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.ceil(
    (target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
  );

  const formattedDate = target.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  if (diffDays < 0) {
    return {
      statusLabel: `Expired ${Math.abs(diffDays)}d ago`,
      formattedDate,
      diffDays,
      tone: "danger" as const,
    };
  }
  if (diffDays === 0) {
    return {
      statusLabel: "Expires Today",
      formattedDate,
      diffDays,
      tone: "danger" as const,
    };
  }
  if (diffDays <= 15) {
    return {
      statusLabel: `${diffDays}d left`,
      formattedDate,
      diffDays,
      tone: "urgent" as const,
    };
  }
  if (diffDays <= 30) {
    return {
      statusLabel: `${diffDays}d left`,
      formattedDate,
      diffDays,
      tone: "warning" as const,
    };
  }
  return {
    statusLabel: `${diffDays}d left`,
    formattedDate,
    diffDays,
    tone: "ok" as const,
  };
}

// Engine oil: Amber <= 500 km left, Red <= 100 km left (or overdue).
// Stays active until an oil change log is entered (updating last_oil_odo / last_oil_date).
function getEngineOilStatus(vehicle: Vehicle, currentOdo: number) {
  const intervalMonths = Math.max(1, Number(vehicle.oil_interval_months ?? 6));
  const intervalKm = Math.max(100, Number(vehicle.oil_interval_km ?? 5000));

  const baseDateStr = vehicle.last_oil_date || vehicle.last_service_date;
  const baseOdo = Number(
    vehicle.last_oil_odo ?? vehicle.last_service_odo ?? vehicle.initial_odo ?? 0,
  );

  const targetOdo = baseOdo + intervalKm;
  const kmLeft = Math.max(0, targetOdo - currentOdo);
  const kmOverdue = Math.max(0, currentOdo - targetOdo);

  let daysLeft: number | null = null;
  let dueDateFormatted: string | null = null;

  if (baseDateStr) {
    const start = new Date(`${baseDateStr}T00:00:00`);
    if (!Number.isNaN(start.getTime())) {
      const dueDate = new Date(start);
      dueDate.setMonth(dueDate.getMonth() + intervalMonths);

      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      daysLeft = Math.ceil(
        (dueDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
      );
      dueDateFormatted = dueDate.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    }
  }

  const isRed = targetOdo > 0 && kmLeft <= 100;
  const isAmber = !isRed && targetOdo > 0 && kmLeft <= 500;

  let statusLabel: string;
  if (isRed) {
    statusLabel =
      kmOverdue > 0
        ? `Overdue ${kmOverdue.toLocaleString()} km`
        : `${kmLeft.toLocaleString()} km left`;
  } else if (isAmber) {
    statusLabel = `${kmLeft.toLocaleString()} km left`;
  } else {
    statusLabel = `${kmLeft.toLocaleString()} km left`;
  }

  const subtitle = `${intervalMonths}m / ${intervalKm.toLocaleString()} km • ${
    daysLeft !== null
      ? `${Math.max(0, daysLeft)}d`
      : dueDateFormatted || "Set date"
  } or ${kmLeft.toLocaleString()} km left`;

  const tone = isRed
    ? ("danger" as const)
    : isAmber
      ? ("warning" as const)
      : ("ok" as const);

  return {
    statusLabel,
    subtitle,
    tone,
    isAmber,
    isRed,
    intervalMonths,
    intervalKm,
    baseDateStr: baseDateStr || getLocalDateString(0),
    baseOdo,
    targetOdo,
    kmLeft,
    daysLeft,
  };
}

function TelltaleIcon({ item }: { item: TelltaleIndicator }) {
  const Icon = item.icon;
  const sizeClass =
    item.key === "pucc" || item.key === "oil"
      ? "w-3 h-3 sm:w-3.5 sm:h-3.5"
      : "w-2.5 h-2.5 sm:w-3 sm:h-3";

  return (
    <Icon
      className={`${sizeClass} ${
        item.severity === "red"
          ? "text-rose-500 animate-pulse drop-shadow-[0_0_5px_rgba(244,63,94,0.85)]"
          : "text-amber-400 drop-shadow-[0_0_5px_rgba(251,191,36,0.75)]"
      }`}
    />
  );
}

function ClusterDial({
  uid,
  numericValue,
  maxScale,
  ticks,
  displayValue,
  unitLabel,
  subLabel,
  needleColor,
  enhancedTheme,
  isDark,
  telltales = [],
  tickIntervals = 30,
  majorEvery = 5,
}: {
  uid: string;
  numericValue: number;
  maxScale: number;
  ticks: number[];
  displayValue: string;
  unitLabel: string;
  subLabel: string;
  needleColor: string;
  enhancedTheme: boolean;
  isDark: boolean;
  telltales?: TelltaleIndicator[];
  tickIntervals?: number;
  majorEvery?: number;
}) {
  const dialCx = 110;
  const dialCy = 95;
  const startAngle = -114;
  const endAngle = 114;
  const totalSweep = endAngle - startAngle;
  const safeMax = Math.max(1, maxScale);
  const ratio = Math.min(1, Math.max(0, numericValue / safeMax));
  const needleAngle = startAngle + ratio * totalSweep;

  const outerTickR = 95;
  const majorTickInnerR = 82;
  const minorTickInnerR = 88;
  const labelR = 67;
  const innerArcR = 49;

  const neonRed = "#ef4444";
  const tickActiveColor = enhancedTheme ? neonRed : needleColor;
  const innerArcStroke = isDark ? "#ffffff" : "#025cbc";

  const trackArcPath = describeArc(
    dialCx,
    dialCy,
    innerArcR,
    startAngle,
    endAngle,
  );
  const activeArcPath =
    ratio > 0.005
      ? describeArc(dialCx, dialCy, innerArcR, startAngle, needleAngle)
      : "";

  const tipPt = polarToCartesian(dialCx, dialCy, outerTickR, needleAngle);
  const baseLeftPt = polarToCartesian(dialCx, dialCy, 2.4, needleAngle - 90);
  const baseRightPt = polarToCartesian(dialCx, dialCy, 2.4, needleAngle + 90);
  const tipLeftPt = polarToCartesian(tipPt.x, tipPt.y, 0.5, needleAngle - 90);
  const tipRightPt = polarToCartesian(tipPt.x, tipPt.y, 0.5, needleAngle + 90);

  const bladePolygon = `${baseLeftPt.x.toFixed(2)},${baseLeftPt.y.toFixed(2)} ${tipLeftPt.x.toFixed(2)},${tipLeftPt.y.toFixed(2)} ${tipRightPt.x.toFixed(2)},${tipRightPt.y.toFixed(2)} ${baseRightPt.x.toFixed(2)},${baseRightPt.y.toFixed(2)}`;
  const coreEnd = polarToCartesian(dialCx, dialCy, outerTickR - 4, needleAngle);

  return (
    <div className="relative flex-1 min-w-0 max-w-[196px] h-44 flex items-center justify-center self-center my-auto">
      <svg viewBox="0 0 220 156" className="w-full h-full overflow-visible">
        <defs>
          <filter
            id={`neonGlow-${uid}`}
            x="-45%"
            y="-45%"
            width="190%"
            height="190%"
          >
            <feGaussianBlur
              stdDeviation={enhancedTheme ? "2.8" : "1.4"}
              result="blur1"
            />
            <feGaussianBlur
              stdDeviation={enhancedTheme ? "5.5" : "2.0"}
              result="blur2"
            />
            <feMerge>
              <feMergeNode in="blur2" />
              <feMergeNode in="blur1" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {Array.from({ length: tickIntervals + 1 }).map((_, idx) => {
          const stepRatio = idx / tickIntervals;
          const angle = startAngle + stepRatio * totalSweep;
          const isMajor = idx % majorEvery === 0;
          const pOuter = polarToCartesian(dialCx, dialCy, outerTickR, angle);
          const pInner = polarToCartesian(
            dialCx,
            dialCy,
            isMajor ? majorTickInnerR : minorTickInnerR,
            angle,
          );
          const isLit = stepRatio <= ratio;

          return (
            <line
              key={idx}
              x1={pInner.x}
              y1={pInner.y}
              x2={pOuter.x}
              y2={pOuter.y}
              stroke={isLit ? tickActiveColor : "currentColor"}
              strokeOpacity={isLit ? 0.96 : isMajor ? 0.48 : 0.24}
              strokeWidth={isMajor ? 2.5 : 1.5}
              strokeLinecap="round"
            />
          );
        })}

        {ticks.map((val) => {
          const angle = startAngle + (val / safeMax) * totalSweep;
          const pos = polarToCartesian(dialCx, dialCy, labelR, angle);
          return (
            <text
              key={val}
              x={pos.x}
              y={pos.y}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize="10"
              fontWeight="800"
              fill="currentColor"
              fillOpacity=".80"
            >
              {val}
            </text>
          );
        })}

        <path
          d={trackArcPath}
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.16"
          strokeWidth="3"
          strokeLinecap="round"
        />

        {activeArcPath && (
          <path
            d={activeArcPath}
            fill="none"
            stroke={innerArcStroke}
            strokeOpacity={isDark ? 0.92 : 0.85}
            strokeWidth="3"
            strokeLinecap="butt"
            filter={
              isDark && enhancedTheme ? `url(#neonGlow-${uid})` : undefined
            }
          />
        )}

        <polygon
          points={bladePolygon}
          fill={needleColor}
          filter={`url(#neonGlow-${uid})`}
        />
        <line
          x1={dialCx}
          y1={dialCy}
          x2={coreEnd.x}
          y2={coreEnd.y}
          stroke="#ffffff"
          strokeOpacity="0.88"
          strokeWidth=".95"
          strokeLinecap="round"
        />
      </svg>

      <div
        style={{ left: "50%", top: "66.5%" }}
        className="pointer-events-none select-none -translate-x-1/2 -translate-y-1/2 absolute z-10 text-xs sm:text-sm font-extrabold leading-none text-[#025cbc] dark:text-[#3898ec]"
      >
        {unitLabel}
      </div>

      {telltales.map((item) => {
        const pt = polarToCartesian(
          dialCx,
          dialCy,
          item.radius ?? 33,
          item.angleDeg,
        );
        const leftPct = (pt.x / 220) * 100;
        const topPct = (pt.y / 156) * 100;

        return (
          <div
            key={item.key}
            title={item.label}
            aria-label={item.label}
            style={{ left: `${leftPct}%`, top: `${topPct}%` }}
            className="pointer-events-none select-none -translate-x-1/2 -translate-y-1/2 absolute z-10"
          >
            <TelltaleIcon item={item} />
          </div>
        );
      })}

      <div className="absolute bottom-4 sm:bottom-1.5 flex flex-col items-center pointer-events-none">
        <span className="text-xl sm:text-[23px] font-black tabular-nums tracking-tight leading-none text-[var(--text-main)]">
          {displayValue}
        </span>
        <div className="text-[10px] font-extrabold uppercase tracking-[0.15em] -mt-0.5 whitespace-nowrap text-[var(--text-main)]">
          {subLabel}
        </div>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const {
    user,
    signInWithGoogle,
    signInWithPassword,
    signInWithSyncId,
    signInWithPasskey,
    vehicles,
    activeVehicle,
    setActiveVehicleId,
    updateVehicle,
    logs,
    addLog,
    deleteLog,
    owner,
  } = useApp();
  const { enhancedTheme } = useDashboardTheme();
  const liveWeather = useLiveWashWeather();

  const [isDark, setIsDark] = useState(true);
  const [clusterLivery, setClusterLivery] =
    useState<ClusterLiveryId>("default");

  const [loginIdentifier, setLoginIdentifier] = useState("");
  const [loginSecret, setLoginSecret] = useState("");
  const [authError, setAuthError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);

  const [quickModalType, setQuickModalType] = useState<
    "wash" | "service" | null
  >(null);
  const [quickDate, setQuickDate] = useState<string>(() =>
    getLocalDateString(0),
  );
  const [quickAmount, setQuickAmount] = useState<string>("");
  const [quickOdo, setQuickOdo] = useState<string>("");
  const [quickBusy, setQuickBusy] = useState(false);

  const [isOilModalOpen, setIsOilModalOpen] = useState(false);
  const [oilLastDateInput, setOilLastDateInput] = useState("");
  const [oilLastOdoInput, setOilLastOdoInput] = useState("");
  const [oilTodayOdoInput, setOilTodayOdoInput] = useState("");
  const [oilCostInput, setOilCostInput] = useState("");
  const [oilBusy, setOilBusy] = useState(false);

  const [greeting, setGreeting] = useState("Welcome back");
  const [logsExpanded, setLogsExpanded] = useState(false);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const syncThemeAndLivery = () => {
      try {
        setIsDark(document.documentElement.classList.contains("dark"));
        const attr = document.documentElement.dataset.f1Team as
          | ClusterLiveryId
          | undefined;
        const saved = window.localStorage.getItem(
          LIVERY_STORAGE_KEY,
        ) as ClusterLiveryId | null;
        const candidate = attr || saved;
        if (candidate && VALID_LIVERIES.includes(candidate)) {
          setClusterLivery(candidate);
        } else {
          setClusterLivery("default");
        }
      } catch {
        setClusterLivery("default");
      }
    };

    syncThemeAndLivery();

    const observer = new MutationObserver(syncThemeAndLivery);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-f1-team"],
    });

    const onStorage = (e: StorageEvent) => {
      if (e.key === LIVERY_STORAGE_KEY) syncThemeAndLivery();
    };
    window.addEventListener("storage", onStorage);

    return () => {
      observer.disconnect();
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    const updateGreeting = () => {
      const hour = new Date().getHours();
      if (hour < 12) setGreeting("Good Morning");
      else if (hour < 17) setGreeting("Good Afternoon");
      else setGreeting("Good Evening");
    };
    updateGreeting();
    const timer = setInterval(updateGreeting, 60000);
    return () => clearInterval(timer);
  }, []);

  const cycleVehicle = (direction: "next" | "prev") => {
    if (vehicles.length <= 1 || !activeVehicle) return;
    const currentIndex = vehicles.findIndex((v) => v.id === activeVehicle.id);
    if (currentIndex === -1) return;

    const nextIndex =
      direction === "next"
        ? (currentIndex + 1) % vehicles.length
        : (currentIndex - 1 + vehicles.length) % vehicles.length;

    setActiveVehicleId(vehicles[nextIndex].id);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (vehicles.length <= 1) return;
    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStartRef.current || vehicles.length <= 1) return;
    const touch = e.touches[0];
    const deltaX = touch.clientX - touchStartRef.current.x;
    const deltaY = touch.clientY - touchStartRef.current.y;

    if (Math.abs(deltaX) > Math.abs(deltaY) * 1.25) {
      setSwipeOffset(Math.max(-36, Math.min(36, deltaX * 0.28)));
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!touchStartRef.current || vehicles.length <= 1) {
      setSwipeOffset(0);
      return;
    }

    const touch = e.changedTouches[0];
    const deltaX = touch.clientX - touchStartRef.current.x;
    const deltaY = touch.clientY - touchStartRef.current.y;

    if (Math.abs(deltaX) > 55 && Math.abs(deltaX) > Math.abs(deltaY) * 1.3) {
      if (deltaX < 0) {
        cycleVehicle("next");
      } else {
        cycleVehicle("prev");
      }
    }

    touchStartRef.current = null;
    setSwipeOffset(0);
  };

  const vLogs = activeVehicle
    ? logs.filter((l) => l.vehicle_id === activeVehicle.id)
    : [];

  const lastFiveAddedLogs = useMemo(() => {
    if (!activeVehicle) return [];
    const matching = logs.filter((l) => l.vehicle_id === activeVehicle.id);
    return [...matching]
      .sort((a, b) => {
        const rankA = getInsertionOrderRank(a);
        const rankB = getInsertionOrderRank(b);
        return rankB - rankA;
      })
      .slice(0, 5);
  }, [logs, activeVehicle]);

  const fuelLogs = vLogs.filter((l) => l.type === "fuel");

  const latestOdo = activeVehicle
    ? Math.max(
        activeVehicle.initial_odo || 0,
        ...vLogs.map((l) => l.odo_reading || 0),
      )
    : 0;

  const validMileages = fuelLogs
    .map((l) => l.calculated_mileage)
    .filter((m): m is number => m !== null && m !== undefined && m > 0);

  const avgMileageNum =
    validMileages.length > 0
      ? validMileages.reduce((a, b) => a + b, 0) / validMileages.length
      : 0;

  const latestMileageNum = validMileages.length > 0 ? validMileages[0] : 0;

  const bestMileageNum =
    validMileages.length > 0 ? Math.max(...validMileages) : 0;

  const avgMileage = avgMileageNum > 0 ? avgMileageNum.toFixed(2) : "0.0";
  const latestMileageOneDec =
    latestMileageNum > 0 ? latestMileageNum.toFixed(1) : "0.0";
  const bestMileageOneDec =
    bestMileageNum > 0 ? bestMileageNum.toFixed(1) : "—";

  const tankCapacityLiters =
    Number(activeVehicle?.tank_capacity || 0) > 0
      ? Number(activeVehicle?.tank_capacity)
      : 37;
  const estimatedRangeKm =
    avgMileageNum > 0 ? Math.round(tankCapacityLiters * avgMileageNum) : 0;

  const currentMonth = getMonthPrefix(0);
  const previousMonth = getMonthPrefix(-1);

  const monthlySpend = vLogs
    .filter((l) => l.date.startsWith(currentMonth))
    .reduce((sum, l) => sum + Number(l.amount || 0), 0);

  const lastMonthSpend = vLogs
    .filter((l) => l.date.startsWith(previousMonth))
    .reduce((sum, l) => sum + Number(l.amount || 0), 0);

  const monthlyDeltaPct =
    lastMonthSpend > 0
      ? Math.round(((monthlySpend - lastMonthSpend) / lastMonthSpend) * 100)
      : null;

  const totalFuelLiters = fuelLogs.reduce(
    (sum, l) => sum + Number(l.fuel_liters || 0),
    0,
  );
  const totalFuelLitersWhole = Math.round(totalFuelLiters);

  const totalFuelSpend = fuelLogs.reduce(
    (sum, l) => sum + Number(l.amount || 0),
    0,
  );
  const totalAllSpend = vLogs.reduce(
    (sum, l) => sum + Number(l.amount || 0),
    0,
  );
  const nonFuelSpend = Math.max(0, totalAllSpend - totalFuelSpend);

  const baselineOdo = activeVehicle?.initial_odo || 0;
  const trackedDistance =
    latestOdo > baselineOdo ? latestOdo - baselineOdo : latestOdo;

  const fuelCostPerKm =
    trackedDistance > 0 ? totalFuelSpend / trackedDistance : 0;
  const allInCostPerKm =
    trackedDistance > 0 ? totalAllSpend / trackedDistance : 0;
  const fuelShareOfCostPct =
    totalAllSpend > 0 ? Math.round((totalFuelSpend / totalAllSpend) * 100) : 0;

  const insuranceCountdown = getRenewalCountdown(
    activeVehicle?.insurance_expiry,
  );
  const pucCountdown = getRenewalCountdown(activeVehicle?.puc_expiry);
  const rcCountdown = getRenewalCountdown(activeVehicle?.rc_expiry);

  const renewalItems = [
    {
      label: "Insurance",
      info: insuranceCountdown,
    },
    {
      label: "PUC",
      info: pucCountdown,
    },
    {
      label: "RC / Fitness",
      info: rcCountdown,
    },
  ];

  const engineOilStatus = activeVehicle
    ? getEngineOilStatus(activeVehicle, latestOdo)
    : null;

  const hasExpiredRenewal = renewalItems.some((r) => r.info?.tone === "danger");
  const hasUrgentRenewal = renewalItems.some(
    (r) => r.info?.tone === "urgent" || r.info?.tone === "danger",
  );

  const maint = activeVehicle
    ? calculateMaintenanceStatus(activeVehicle, latestOdo, liveWeather)
    : null;

  // 1. Wash: Amber <= 7d, Red <= 2d (stays Red until wash log entered)
  const washRed = Boolean(maint?.isWashRed || PREVIEW_CLUSTER_TELLTALES);
  const washAmber = Boolean(
    !washRed && (maint?.isWashAmber || PREVIEW_CLUSTER_TELLTALES),
  );

  // 2. Engine Oil: Amber <= 500 km, Red <= 100 km (cleared once oil change log entered)
  const oilRed = Boolean(engineOilStatus?.isRed || PREVIEW_CLUSTER_TELLTALES);
  const oilAmber = Boolean(
    !oilRed && (engineOilStatus?.isAmber || PREVIEW_CLUSTER_TELLTALES),
  );

  // 3. Service: Amber <= 500 km, Red <= 100 km (cleared once service log entered)
  const serviceRed = Boolean(
    maint?.isServiceRed || PREVIEW_CLUSTER_TELLTALES,
  );
  const serviceAmber = Boolean(
    !serviceRed && (maint?.isServiceAmber || PREVIEW_CLUSTER_TELLTALES),
  );

  // 4. PUCC: Amber <= 15d, Red <= 5d (cleared once PUCC expiry is updated)
  const pucDays = pucCountdown?.diffDays;
  const pucRed = Boolean(
    (pucCountdown && pucDays !== undefined && pucDays <= 5) ||
      PREVIEW_CLUSTER_TELLTALES,
  );
  const pucAmber = Boolean(
    !pucRed &&
      ((pucCountdown && pucDays !== undefined && pucDays <= 15) ||
        PREVIEW_CLUSTER_TELLTALES),
  );

  // Insurance telltale (only surfaces inside Amber <= 30d or Red <= 7d)
  const insDays = insuranceCountdown?.diffDays;
  const insRed = Boolean(insuranceCountdown && insDays !== undefined && insDays <= 7);
  const insAmber = Boolean(
    !insRed && insuranceCountdown && insDays !== undefined && insDays <= 30,
  );

  const leftGaugeTelltales: TelltaleIndicator[] = useMemo(() => {
    const list: TelltaleIndicator[] = [];
    if (washRed || washAmber) {
      list.push({
        key: "wash",
        label: washRed ? "Wash urgent (<=2d)" : "Wash due soon (<=7d)",
        severity: washRed ? "red" : "amber",
        icon: Droplets,
        angleDeg: 85,
        radius: 30,
      });
    }
    if (oilRed || oilAmber) {
      list.push({
        key: "oil",
        label: oilRed
          ? "Engine oil urgent (<=100 km)"
          : "Engine oil due soon (<=500 km)",
        severity: oilRed ? "red" : "amber",
        icon: EngineOilCanIcon,
        angleDeg: -40,
        radius: 30,
      });
    }
    return list;
  }, [washRed, washAmber, oilRed, oilAmber]);

  const centerTopTelltale: TelltaleIndicator | null =
    serviceRed || serviceAmber
      ? {
          key: "service",
          label: serviceRed
            ? "Service urgent (<=100 km)"
            : "Service due soon (<=500 km)",
          severity: serviceRed ? "red" : "amber",
          icon: Wrench,
          angleDeg: 0,
        }
      : null;

  const rightGaugeTelltales: TelltaleIndicator[] = useMemo(() => {
    const list: TelltaleIndicator[] = [];
    if (pucRed || pucAmber) {
      list.push({
        key: "pucc",
        label: pucRed ? "PUCC urgent (<=5d)" : "PUCC due soon (<=15d)",
        severity: pucRed ? "red" : "amber",
        icon: ExhaustSystemIcon,
        angleDeg: -85,
        radius: 30,
      });
    }
    if (insRed || insAmber) {
      list.push({
        key: "insurance",
        label: insRed ? "Insurance urgent (<=7d)" : "Insurance due (<=30d)",
        severity: insRed ? "red" : "amber",
        icon: FileText,
        angleDeg: 40,
        radius: 30,
      });
    }
    return list;
  }, [pucRed, pucAmber, insRed, insAmber]);

  const isRainyWeather = Boolean(
    liveWeather &&
    ((liveWeather.precipitationMm || 0) >= 0.3 ||
      (liveWeather.upcomingRainMm || 0) >= 4),
  );

  const isCloudyWeather = Boolean(
    liveWeather &&
    !isRainyWeather &&
    ((liveWeather.humidityPct || 0) >= 80 ||
      (liveWeather.temperatureC ?? 26) < 22),
  );

  const serviceIntervalKm = activeVehicle?.service_interval_km || 10000;
  const baseServiceOdo =
    activeVehicle?.last_service_odo || activeVehicle?.initial_odo || 0;
  const nextServiceTargetOdo = baseServiceOdo + serviceIntervalKm;
  const kmSinceService = activeVehicle
    ? Math.max(0, latestOdo - baseServiceOdo)
    : 0;

  const washProgressPct =
    maint && maint.washInterval > 0
      ? Math.min(
          100,
          Math.max(
            0,
            ((maint.washInterval - maint.washDaysLeft) / maint.washInterval) *
              100,
          ),
        )
      : 0;

  const serviceProgressPct = activeVehicle
    ? Math.min(100, Math.max(0, (kmSinceService / serviceIntervalKm) * 100))
    : 0;

  const needleColor = getLiveryNeedleColor(clusterLivery, enhancedTheme);

  const ringCircumference = 113.1;
  const washRingOffset = ringCircumference * (1 - washProgressPct / 100);
  const serviceRingOffset = ringCircumference * (1 - serviceProgressPct / 100);

  const openQuickCareModal = (
    e: React.MouseEvent,
    type: "wash" | "service",
  ) => {
    e.stopPropagation();
    if (!activeVehicle) return;
    setQuickDate(getLocalDateString(0));
    setQuickAmount("");
    setQuickOdo(latestOdo > 0 ? String(latestOdo) : "");
    setQuickModalType(type);
  };

  const handleConfirmQuickLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVehicle || !quickModalType || quickBusy) return;

    setQuickBusy(true);
    const parsedOdo = quickOdo ? Math.max(0, Number(quickOdo)) : latestOdo;
    const parsedAmount = quickAmount ? Math.max(0, Number(quickAmount)) : 0;

    await addLog({
      vehicle_id: activeVehicle.id,
      type: quickModalType,
      date: quickDate || getLocalDateString(0),
      created_at: new Date().toISOString(),
      amount: parsedAmount,
      odo_reading: parsedOdo || null,
      category: quickModalType === "wash" ? "Wash" : "Service",
      notes:
        quickModalType === "wash"
          ? "Vehicle Wash"
          : "Periodic Service Completed",
    });

    setQuickBusy(false);
    setQuickAmount("");
    setQuickModalType(null);
  };

  const openEngineOilModal = () => {
    if (!activeVehicle || !engineOilStatus) return;
    setOilLastDateInput(engineOilStatus.baseDateStr);
    setOilLastOdoInput(
      engineOilStatus.baseOdo > 0 ? String(engineOilStatus.baseOdo) : "",
    );
    setOilTodayOdoInput(latestOdo > 0 ? String(latestOdo) : "");
    setOilCostInput("");
    setIsOilModalOpen(true);
  };

  const handleLogOilChangeToday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVehicle || oilBusy) return;
    setOilBusy(true);

    const todayStr = getLocalDateString(0);
    const parsedTodayOdo = oilTodayOdoInput
      ? Math.max(0, Number(oilTodayOdoInput))
      : latestOdo;
    const parsedCost = oilCostInput ? Math.max(0, Number(oilCostInput)) : 0;

    updateVehicle(activeVehicle.id, {
      last_oil_date: todayStr,
      last_oil_odo: parsedTodayOdo,
    });

    await addLog({
      vehicle_id: activeVehicle.id,
      type: "service",
      date: todayStr,
      created_at: new Date().toISOString(),
      amount: parsedCost,
      odo_reading: parsedTodayOdo || null,
      category: "Service",
      notes: "Engine Oil Change",
    });

    setOilBusy(false);
    setIsOilModalOpen(false);
  };

  const handleSaveLastOilBaseline = () => {
    if (!activeVehicle) return;
    const parsedLastOdo =
      oilLastOdoInput !== "" ? Math.max(0, Number(oilLastOdoInput)) : 0;
    updateVehicle(activeVehicle.id, {
      last_oil_date: oilLastDateInput || getLocalDateString(0),
      last_oil_odo: parsedLastOdo,
    });
    setIsOilModalOpen(false);
  };

  const handleDeleteRecent = async (id: string, label: string) => {
    if (!confirm(`Delete "${label}" log?`)) return;
    await deleteLog(id);
  };

  const driverFirstName = (
    owner.fullName ||
    user?.user_metadata?.full_name ||
    user?.email?.split("@")[0] ||
    "Driver"
  ).split(" ")[0];

  const latestAddedLog = lastFiveAddedLogs[0] || null;
  const vehicleAvatarKey =
    (activeVehicle as { avatar?: string | null } | null)?.avatar || null;
  const vehicleYear =
    (activeVehicle as { year?: number | string | null } | null)?.year || null;

  const inputClass =
    "flex items-center w-full h-11 mt-1.5 px-3.5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] text-[16px] sm:text-sm font-medium leading-none appearance-none focus:outline-none";

  const authInputClass =
    "flex items-center w-full h-11 px-3.5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] text-[16px] sm:text-sm font-medium leading-none appearance-none focus:outline-none";

  return (
    <div className="w-full max-w-full overflow-hidden">
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        style={{
          transform:
            swipeOffset !== 0 ? `translateX(${swipeOffset}px)` : undefined,
        }}
        className="w-full max-w-full space-y-4 transition-transform duration-200 ease-out"
      >
        <div className="px-1 flex items-center justify-between gap-2">
          <p className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-muted)] truncate">
            {greeting}, {user ? driverFirstName : "Guest"}
          </p>

          <div className="flex items-center gap-2 shrink-0">
            {liveWeather && (
              <div
                title={`${Math.round(liveWeather.temperatureC)}°C • ${Math.round(liveWeather.humidityPct)}% humidity${maint ? ` • Wash schedule: ${maint.seasonLabel}` : ""}`}
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border tabular-nums ${
                  isRainyWeather
                    ? "bg-sky-500/15 border-sky-400/40 text-sky-700 dark:text-sky-300"
                    : isCloudyWeather
                      ? "bg-slate-500/15 border-slate-400/35 text-slate-700 dark:text-slate-300"
                      : "bg-[var(--accent-secondary)] border-[var(--border-color)] text-[var(--text-main)]"
                }`}
              >
                {isRainyWeather ? (
                  <CloudRain className="w-3 h-3 shrink-0 text-sky-500" />
                ) : isCloudyWeather ? (
                  <Cloud className="w-3 h-3 shrink-0 text-slate-500 dark:text-slate-300" />
                ) : (
                  <Sun className="w-3 h-3 shrink-0 text-amber-500" />
                )}
                <span>{Math.round(liveWeather.temperatureC)}°C</span>
                <span className="text-[var(--text-muted)]">
                  {"- "}
                  {Math.round(liveWeather.humidityPct)}%
                </span>
              </div>
            )}

            {user && vehicles.length > 1 && (
              <div
                className="flex items-center gap-1.5"
                aria-label="Switch vehicle"
              >
                {vehicles.map((v) => {
                  const isCurrent = v.id === activeVehicle?.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setActiveVehicleId(v.id)}
                      title={`Switch to ${v.name}`}
                      aria-label={`Switch to ${v.name}`}
                      className={`h-1.5 rounded-full transition-all cursor-pointer ${
                        isCurrent
                          ? "w-5 bg-[#025cbc] dark:bg-[#3898ec]"
                          : "w-1.5 bg-[var(--text-muted)]/35 hover:bg-[var(--text-muted)]/60"
                      }`}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* 1. Hero Tile: Car Details / Multi-Method Sign-In */}
        {!user ? (
          <div
            style={
              enhancedTheme
                ? {
                    backgroundImage:
                      "radial-gradient(circle at 82% 35%, rgba(167, 199, 231, 0.35) 0%, rgba(251, 146, 158, 0.22) 52%, transparent 80%)",
                  }
                : undefined
            }
            className="funky-card p-5 sm:p-6 relative overflow-hidden max-w-full space-y-4"
          >
            <div className="space-y-1.5 min-w-0">
              <div
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-extrabold border ${
                  enhancedTheme
                    ? "bg-[#0e84eb]/12 border-[#0e84eb]/30 text-[#025cbc] dark:text-[#60a5fa]"
                    : "bg-[var(--accent-secondary)] border-[var(--border-color)]"
                }`}
              >
                <Sparkles className="w-3 h-3 shrink-0" />
                <span>GARAGE &amp; TELEMETRY</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-black tracking-tight leading-tight">
                Atlas Telemetry
              </h1>
              <p className="text-xs font-semibold text-[var(--text-muted)] leading-relaxed">
                Sign in with Google, Face ID Passkey, Email, or your Atlas Sync
                ID to access your synced garage.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={signInWithGoogle}
                className="funky-btn-primary px-4 py-2.5 rounded-full font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Continue with Google</span>
              </button>

              <button
                type="button"
                disabled={authBusy}
                onClick={async () => {
                  setAuthError("");
                  setAuthBusy(true);
                  const res = await signInWithPasskey();
                  setAuthBusy(false);
                  if (res.error) setAuthError(res.error);
                }}
                className="funky-btn px-4 py-2.5 rounded-full bg-[var(--accent-secondary)] font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Fingerprint className="w-3.5 h-3.5" />
                <span>
                  {authBusy ? "Checking..." : "Sign in with Passkey"}
                </span>
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setAuthError("");
                setAuthBusy(true);
                const idVal = loginIdentifier.trim();
                const res = idVal.includes("@")
                  ? await signInWithPassword(idVal, loginSecret)
                  : await signInWithSyncId(idVal, loginSecret);
                setAuthBusy(false);
                if (res.error) setAuthError(res.error);
              }}
              className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={loginIdentifier}
                  onChange={(e) => setLoginIdentifier(e.target.value)}
                  placeholder="Atlas Sync ID (ATL-XXXXXX) or Email"
                  className={authInputClass}
                />
                <input
                  type="password"
                  required
                  value={loginSecret}
                  onChange={(e) => setLoginSecret(e.target.value)}
                  placeholder="PIN or Password"
                  className={authInputClass}
                />
              </div>

              {authError && (
                <p className="text-xs font-bold text-red-500">{authError}</p>
              )}

              <button
                type="submit"
                disabled={authBusy}
                className="funky-btn w-full py-2.5 rounded-full bg-[var(--accent-secondary)] font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>
                  {authBusy
                    ? "Signing in..."
                    : "Sign in with Sync ID / Email & PIN"}
                </span>
              </button>
            </form>
          </div>
        ) : (
          <div
            style={
              enhancedTheme
                ? {
                    backgroundImage:
                      "radial-gradient(circle at 78% 42%, rgba(148, 197, 255, 0.34) 0%, rgba(251, 113, 133, 0.22) 55%, rgba(255, 255, 255, 0.14) 100%)",
                  }
                : undefined
            }
            className="funky-card py-4 px-5 sm:py-4.5 sm:px-6 min-h-[124px] sm:min-h-[132px] relative overflow-hidden flex items-stretch max-w-full"
          >
            {enhancedTheme && activeVehicle && (
              <div
                style={{
                  WebkitMaskImage:
                    "linear-gradient(to right, #000 0%, #000 54%, rgba(0, 0, 0, 0.42) 78%, transparent 100%)",
                  maskImage:
                    "linear-gradient(to right, #000 0%, #000 54%, rgba(0, 0, 0, 0.42) 78%, transparent 100%)",
                }}
                className="pointer-events-none select-none absolute top-4 bottom-0 left-[46%] sm:left-[50%] right-0 flex items-end justify-end z-0 [&_div]:!w-full [&_div]:!h-full [&_div]:!max-w-none [&_div]:!max-h-none [&_div]:!flex [&_div]:!items-end [&_div]:!justify-end [&_img]:!w-full [&_img]:!h-full [&_img]:!max-w-none [&_img]:!max-h-none [&_img]:!scale-[1.49] sm:[&_img]:!scale-[1.60] [&_img]:!translate-y-11 sm:[&_img]:!translate-y-12 [&_img]:!origin-bottom-right [&_img]:!object-contain [&_img]:!object-right-bottom"
              >
                <VehicleAvatar
                  avatarKey={vehicleAvatarKey}
                  vehicleId={activeVehicle.id}
                  className="w-full h-full scale-[1.49] sm:scale-[1.60] translate-y-11 sm:translate-y-12 origin-bottom-right object-contain object-right-bottom"
                />
              </div>
            )}

            <div className="relative z-10 w-full flex flex-col justify-between gap-1">
              <div className="w-full flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1 pr-2">
                  <div
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-extrabold max-w-full border ${
                      enhancedTheme
                        ? "bg-[#0e84eb]/12 border-[#0e84eb]/35 text-[#025cbc] dark:text-[#60a5fa]"
                        : "bg-[var(--accent-secondary)] border-[var(--border-color)]"
                    }`}
                  >
                    <Sparkles className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      {activeVehicle
                        ? `${activeVehicle.plate || "IN12AB3456"} • ${activeVehicle.fuel_type}`
                        : "NO VEHICLE SELECTED"}
                    </span>
                  </div>
                  <h1 className="text-3xl sm:text-4xl font-black tracking-tight leading-none pt-0.5 truncate">
                    {activeVehicle ? activeVehicle.name : "Atlas Telemetry"}
                  </h1>
                </div>

                <div className="relative z-20 text-right shrink-0">
                  <div className="text-[10px] font-black uppercase tracking-[0.14em] text-[#081526] dark:text-slate-100 mb-0.5">
                    ODOMETER
                  </div>
                  <div className="text-2xl sm:text-3xl font-black tabular-nums leading-none text-[#06101e] dark:text-white">
                    {latestOdo.toLocaleString()}{" "}
                    <span
                      className={`text-xs sm:text-sm font-extrabold ${
                        enhancedTheme
                          ? "text-[#025cbc] dark:text-[#3898ec]"
                          : "font-bold text-[var(--text-muted)]"
                      }`}
                    >
                      km
                    </span>
                  </div>
                </div>
              </div>

              <p className="text-xs font-semibold text-[var(--text-muted)] truncate pr-28 sm:pr-40">
                {activeVehicle
                  ? vehicleYear
                    ? `${activeVehicle.manufacturer} • ${vehicleYear}`
                    : activeVehicle.manufacturer
                  : "Add a vehicle in Garage to begin"}
              </p>
            </div>
          </div>
        )}

        {/* 2. Dual Cluster Dials + Spent Overview Tile */}
        <div className="funky-card py-5 px-5 sm:py-6 sm:px-6 relative overflow-hidden max-w-full">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
            <Link
              href={user ? "/logs?filter=fuel" : "/"}
              className="sm:col-span-6 flex items-center justify-center gap-0 px-1.5 py-4 sm:px-2.5 sm:py-3 rounded-2xl bg-[var(--accent-secondary)] border border-[var(--border-color)] hover:brightness-105 transition-all min-w-0"
            >
              <ClusterDial
                uid="avg"
                numericValue={avgMileageNum}
                maxScale={30}
                ticks={[0, 5, 10, 15, 20, 25, 30]}
                displayValue={avgMileage}
                unitLabel="kmpl"
                subLabel="Avg Mileage"
                needleColor={needleColor}
                enhancedTheme={enhancedTheme}
                isDark={isDark}
                telltales={leftGaugeTelltales}
              />

              <div className="flex flex-col items-center justify-center text-center px-0.5 self-center my-auto shrink-0 tabular-nums -mx-1.5 z-10">
                {centerTopTelltale && (
                  <div
                    title={centerTopTelltale.label}
                    aria-label={centerTopTelltale.label}
                    className="leading-none mb-1"
                  >
                    <TelltaleIcon item={centerTopTelltale} />
                  </div>
                )}

                <div className="flex flex-col items-center gap-[2px] leading-none">
                  <div className="text-[7px] leading-none font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                    Last
                  </div>
                  <div className="text-[10.5px] leading-[1.05] font-black text-[var(--text-main)]">
                    {latestMileageOneDec}
                  </div>

                  <div className="text-[7px] leading-none font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                    Best
                  </div>
                  <div className="text-[10.5px] leading-[1.05] font-black text-[var(--text-main)]">
                    {bestMileageOneDec}
                  </div>

                  <div className="w-6 border-t border-[var(--border-subtle)]" />

                  <div className="inline-flex items-center justify-center gap-0.5 text-[7px] leading-none font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                    <Fuel
                      className="w-2 h-2 shrink-0"
                      style={{
                        color: enhancedTheme ? "#ef4444" : needleColor,
                      }}
                    />
                    <span>Fuel</span>
                  </div>
                  <div className="text-[10.5px] leading-[1.05] font-black text-[var(--text-main)]">
                    {totalFuelLitersWhole}L
                  </div>
                </div>
              </div>

              <ClusterDial
                uid="range"
                numericValue={estimatedRangeKm}
                maxScale={800}
                ticks={[0, 200, 400, 600, 800]}
                tickIntervals={24}
                majorEvery={6}
                displayValue={
                  estimatedRangeKm > 0 ? `${estimatedRangeKm}` : "0"
                }
                unitLabel="km"
                subLabel="Tank Range"
                needleColor={needleColor}
                enhancedTheme={enhancedTheme}
                isDark={isDark}
                telltales={rightGaugeTelltales}
              />
            </Link>

            <Link
              href={user ? "/logs?filter=all" : "/"}
              className="sm:col-span-6 flex flex-col justify-between gap-3 p-4 rounded-2xl bg-[var(--accent-secondary)] border border-[var(--border-color)] hover:brightness-105 transition-all min-w-0"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-[var(--text-muted)]">
                    This Month
                  </div>
                  <div className="text-xs font-semibold text-[var(--text-muted)] truncate mt-0.5">
                    {lastMonthSpend > 0
                      ? `vs ₹${Math.round(lastMonthSpend).toLocaleString()} last`
                      : "Fuel & care"}
                  </div>
                </div>

                {monthlyDeltaPct !== null && (
                  <span
                    className={`inline-flex items-center gap-0.5 px-2.5 py-0.5 rounded-full text-[10px] font-black border tabular-nums shrink-0 ${
                      monthlyDeltaPct < 0
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-400/40"
                        : monthlyDeltaPct > 0
                          ? "bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-400/40"
                          : "bg-white/20 dark:bg-white/10 text-[var(--text-muted)] border-[var(--border-color)]"
                    }`}
                  >
                    {monthlyDeltaPct < 0
                      ? `↓ ${Math.abs(monthlyDeltaPct)}%`
                      : monthlyDeltaPct > 0
                        ? `↑ ${monthlyDeltaPct}%`
                        : "0%"}
                  </span>
                )}
              </div>

              <div className="my-auto py-1">
                <div className="text-3xl sm:text-4xl font-black tabular-nums leading-none">
                  ₹{monthlySpend.toLocaleString()}
                </div>
                <div className="text-[10.5px] font-semibold text-[var(--text-muted)] mt-1.5">
                  Logged in{" "}
                  {new Date().toLocaleDateString("en-IN", { month: "long" })}
                </div>
              </div>

              <div className="pt-2.5 border-t border-[var(--border-subtle)] flex items-center justify-between text-[10.5px] font-bold text-[var(--text-muted)]">
                <span>
                  All-time: ₹{Math.round(totalAllSpend).toLocaleString()}
                </span>
                <span className="text-[#025cbc] dark:text-[#3898ec] font-extrabold">
                  View Breakdown →
                </span>
              </div>
            </Link>
          </div>
        </div>

        {/* 3. Wash + Service + Engine Oil Tile */}
        <div className="funky-card p-5 space-y-3 max-w-full">
          <div className="grid grid-cols-2 gap-3">
            <div
              onClick={() => user && router.push("/logs?filter=wash")}
              className={`p-3 rounded-2xl border flex flex-col items-center text-center gap-2 cursor-pointer hover:brightness-105 transition-all min-w-0 ${
                washRed
                  ? "bg-rose-500/12 border-rose-500/60 ring-1 ring-rose-500/30"
                  : washAmber
                    ? "bg-amber-500/12 border-amber-500/60 ring-1 ring-amber-500/25"
                    : "bg-[var(--accent-secondary)] border-[var(--border-color)]"
              }`}
            >
              <div className="relative w-12 h-12 flex items-center justify-center">
                <svg viewBox="0 0 44 44" className="w-full h-full -rotate-90">
                  <circle
                    cx="22"
                    cy="22"
                    r="18"
                    fill="none"
                    stroke="currentColor"
                    strokeOpacity="0.14"
                    strokeWidth="4"
                  />
                  <circle
                    cx="22"
                    cy="22"
                    r="18"
                    fill="none"
                    stroke={
                      washRed
                        ? "#f43f5e"
                        : washAmber
                          ? "#f59e0b"
                          : enhancedTheme
                            ? "#0ea5e9"
                            : "#0e84eb"
                    }
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={washRingOffset}
                    className="transition-all duration-700"
                  />
                </svg>
                <Droplets
                  className={`w-4 h-4 absolute ${
                    washRed
                      ? "text-rose-500 animate-pulse"
                      : washAmber
                        ? "text-amber-500"
                        : enhancedTheme
                          ? "text-sky-600 dark:text-sky-400"
                          : "text-[#025cbc] dark:text-[#3898ec]"
                  }`}
                />
              </div>

              <div>
                <div
                  className={`text-xs font-black leading-tight ${
                    washRed
                      ? "text-rose-600 dark:text-rose-300 animate-pulse"
                      : washAmber
                        ? "text-amber-600 dark:text-amber-300"
                        : ""
                  }`}
                >
                  {maint ? `${maint.washDaysLeft}d left` : "Wash"}
                </div>
                <div className="text-[10px] font-semibold text-[var(--text-muted)] truncate max-w-[115px]">
                  {maint ? maint.seasonLabel : "Wash Care"}
                </div>
              </div>

              <button
                type="button"
                disabled={!activeVehicle}
                onClick={(e) => openQuickCareModal(e, "wash")}
                className={`funky-btn w-full py-1 px-2 rounded-full text-[10px] font-extrabold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 ${
                  washRed
                    ? "bg-rose-500/20 border-rose-500/45 text-rose-700 dark:text-rose-200"
                    : washAmber
                      ? "bg-amber-500/20 border-amber-500/45 text-amber-800 dark:text-amber-200"
                      : enhancedTheme
                        ? "bg-sky-500/12 border-sky-400/35 text-sky-700 dark:text-sky-300"
                        : "bg-white/30 dark:bg-white/10"
                }`}
              >
                <CheckCircle2 className="w-2.5 h-2.5" />
                <span>Washed</span>
              </button>
            </div>

            <div
              onClick={() => user && router.push("/logs?filter=service")}
              className={`p-3 rounded-2xl border flex flex-col items-center text-center gap-2 cursor-pointer hover:brightness-105 transition-all min-w-0 ${
                serviceRed
                  ? "bg-rose-500/12 border-rose-500/60 ring-1 ring-rose-500/30"
                  : serviceAmber
                    ? "bg-amber-500/12 border-amber-500/60 ring-1 ring-amber-500/25"
                    : "bg-[var(--accent-secondary)] border-[var(--border-color)]"
              }`}
            >
              <div className="relative w-12 h-12 flex items-center justify-center">
                <svg viewBox="0 0 44 44" className="w-full h-full -rotate-90">
                  <circle
                    cx="22"
                    cy="22"
                    r="18"
                    fill="none"
                    stroke="currentColor"
                    strokeOpacity="0.14"
                    strokeWidth="4"
                  />
                  <circle
                    cx="22"
                    cy="22"
                    r="18"
                    fill="none"
                    stroke={
                      serviceRed
                        ? "#f43f5e"
                        : serviceAmber
                          ? "#f59e0b"
                          : enhancedTheme
                            ? "#10b981"
                            : "#025cbc"
                    }
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={serviceRingOffset}
                    className="transition-all duration-700"
                  />
                </svg>
                <Wrench
                  className={`w-4 h-4 absolute ${
                    serviceRed
                      ? "text-rose-500 animate-pulse"
                      : serviceAmber
                        ? "text-amber-500"
                        : enhancedTheme
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-[#025cbc] dark:text-[#3898ec]"
                  }`}
                />
              </div>

              <div>
                <div
                  className={`text-xs font-black tabular-nums leading-tight ${
                    serviceRed
                      ? "text-rose-600 dark:text-rose-300 animate-pulse"
                      : serviceAmber
                        ? "text-amber-600 dark:text-amber-300"
                        : ""
                  }`}
                >
                  {maint
                    ? `${Math.max(0, maint.serviceKmLeft ?? 0).toLocaleString()} km`
                    : "Service"}
                </div>
                <div className="text-[10px] font-semibold text-[var(--text-muted)] tabular-nums truncate max-w-[125px]">
                  {activeVehicle
                    ? `Due @ ${nextServiceTargetOdo.toLocaleString()} km`
                    : "Next service"}
                </div>
              </div>

              <button
                type="button"
                disabled={!activeVehicle}
                onClick={(e) => openQuickCareModal(e, "service")}
                className={`funky-btn w-full py-1 px-2 rounded-full text-[10px] font-extrabold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 ${
                  serviceRed
                    ? "bg-rose-500/20 border-rose-500/45 text-rose-700 dark:text-rose-200"
                    : serviceAmber
                      ? "bg-amber-500/20 border-amber-500/45 text-amber-800 dark:text-amber-200"
                      : enhancedTheme
                        ? "bg-emerald-500/12 border-emerald-400/35 text-emerald-700 dark:text-emerald-300"
                        : "bg-white/30 dark:bg-white/10"
                }`}
              >
                <CheckCircle2 className="w-2.5 h-2.5" />
                <span>Serviced</span>
              </button>
            </div>
          </div>

          {engineOilStatus && (
            <button
              type="button"
              onClick={openEngineOilModal}
              className={`w-full text-left px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-2 hover:brightness-105 transition-all cursor-pointer ${
                oilRed
                  ? "bg-rose-500/12 border-rose-500/55"
                  : oilAmber
                    ? "bg-amber-500/12 border-amber-500/55"
                    : "bg-[var(--accent-secondary)] border-[var(--border-color)]"
              }`}
            >
              <div className="min-w-0">
                <div className="text-xs font-extrabold">Engine Oil</div>
                <div className="text-[10px] font-semibold text-[var(--text-muted)] truncate">
                  {engineOilStatus.subtitle}
                </div>
              </div>

              <span
                className={`shrink-0 px-2.5 py-1 rounded-full text-[10px] font-black border tabular-nums ${
                  oilRed
                    ? "bg-rose-500/20 text-[#b91c1c] dark:text-red-300 border-rose-500/45 animate-pulse"
                    : oilAmber
                      ? "bg-amber-500/25 text-[#92400e] dark:text-amber-200 border-amber-500/50"
                      : "bg-[#15803d]/15 text-[#14532d] dark:text-emerald-300 border-[#15803d]/40"
                }`}
              >
                {engineOilStatus.statusLabel}
              </span>
            </button>
          )}
        </div>

        {/* 4 & 5. Running Economics Tile + Renewal Dates Tile */}
        {activeVehicle && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Link
              href={user ? "/logs" : "/"}
              className="funky-card p-5 flex flex-col justify-between gap-3.5 hover:brightness-105 transition-all min-w-0"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-black text-sm flex items-center gap-1.5">
                  <Gauge className="w-4 h-4 text-[#025cbc] dark:text-[#3898ec]" />
                  Running Economics
                </span>
                <span
                  className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border tabular-nums ${
                    enhancedTheme
                      ? "bg-[#0e84eb]/12 text-[#025cbc] dark:text-[#60a5fa] border-[#0e84eb]/30"
                      : "bg-[var(--accent-secondary)] border-[var(--border-color)]"
                  }`}
                >
                  {trackedDistance.toLocaleString()} km tracked
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div
                  style={
                    enhancedTheme
                      ? { borderLeftWidth: "3px", borderLeftColor: "#0e84eb" }
                      : undefined
                  }
                  className="p-3 rounded-2xl bg-[var(--accent-secondary)] border border-[var(--border-color)] min-w-0"
                >
                  <div
                    className={`text-[10px] font-extrabold uppercase tracking-wider ${
                      enhancedTheme
                        ? "text-[#025cbc] dark:text-[#60a5fa]"
                        : "text-[var(--text-muted)]"
                    }`}
                  >
                    Fuel Cost / km
                  </div>
                  <div className="text-xl sm:text-2xl font-black tabular-nums mt-0.5">
                    ₹{fuelCostPerKm > 0 ? fuelCostPerKm.toFixed(2) : "0.00"}
                    <span className="text-xs font-bold text-[var(--text-muted)]">
                      /km
                    </span>
                  </div>
                  <div className="text-[10px] font-semibold text-[var(--text-muted)] mt-0.5 tabular-nums">
                    ₹{Math.round(totalFuelSpend).toLocaleString()} fuel
                  </div>
                </div>

                <div
                  style={
                    enhancedTheme
                      ? { borderLeftWidth: "3px", borderLeftColor: "#6366f1" }
                      : undefined
                  }
                  className="p-3 rounded-2xl bg-[var(--accent-secondary)] border border-[var(--border-color)] min-w-0"
                >
                  <div
                    className={`text-[10px] font-extrabold uppercase tracking-wider ${
                      enhancedTheme
                        ? "text-indigo-600 dark:text-indigo-400"
                        : "text-[var(--text-muted)]"
                    }`}
                  >
                    All-In Ownership
                  </div>
                  <div className="text-xl sm:text-2xl font-black tabular-nums mt-0.5">
                    ₹{allInCostPerKm > 0 ? allInCostPerKm.toFixed(2) : "0.00"}
                    <span className="text-xs font-bold text-[var(--text-muted)]">
                      /km
                    </span>
                  </div>
                  <div className="text-[10px] font-semibold text-[var(--text-muted)] mt-0.5 tabular-nums">
                    +₹{Math.round(nonFuelSpend).toLocaleString()} care &amp;
                    parts
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[10px] font-extrabold">
                  <span
                    className={
                      enhancedTheme
                        ? "text-[#025cbc] dark:text-[#60a5fa]"
                        : "text-[var(--text-muted)]"
                    }
                  >
                    Fuel ({fuelShareOfCostPct}%)
                  </span>
                  <span
                    className={
                      enhancedTheme
                        ? "text-indigo-600 dark:text-indigo-400"
                        : "text-[var(--text-muted)]"
                    }
                  >
                    Parts, Service &amp; Wash (
                    {totalAllSpend > 0 ? 100 - fuelShareOfCostPct : 0}%)
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden border border-[var(--border-color)] flex">
                  <div
                    className={`h-full transition-all duration-500 ${
                      enhancedTheme ? "bg-[#0e84eb]" : "bg-[#3898ec]"
                    }`}
                    style={{ width: `${fuelShareOfCostPct}%` }}
                  />
                  <div
                    className={`h-full transition-all duration-500 ${
                      enhancedTheme ? "bg-[#6366f1]" : "bg-[#025cbc]"
                    }`}
                    style={{
                      width: `${totalAllSpend > 0 ? 100 - fuelShareOfCostPct : 0}%`,
                    }}
                  />
                </div>
              </div>
            </Link>

            <div
              className={`funky-card p-5 flex flex-col justify-between gap-3 min-w-0 ${
                hasExpiredRenewal
                  ? "border-rose-500/55"
                  : hasUrgentRenewal
                    ? "border-amber-500/55"
                    : ""
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-black text-sm flex items-center gap-1.5">
                  <ShieldAlert
                    className={`w-4 h-4 ${
                      hasExpiredRenewal
                        ? "text-rose-500 animate-pulse"
                        : hasUrgentRenewal
                          ? "text-amber-500"
                          : enhancedTheme
                            ? "text-[#15803d] dark:text-emerald-400"
                            : "text-[#025cbc] dark:text-[#3898ec]"
                    }`}
                  />
                  Renewal Dates
                  {hasExpiredRenewal ? (
                    <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-rose-500/20 text-rose-600 dark:text-rose-300 border border-rose-500/40 animate-pulse">
                      Expired
                    </span>
                  ) : hasUrgentRenewal ? (
                    <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/40">
                      Due Soon
                    </span>
                  ) : null}
                </span>
                <Link
                  href="/garage"
                  className="text-[11px] font-extrabold text-[#025cbc] dark:text-[#3898ec] hover:opacity-80"
                >
                  Edit Dates →
                </Link>
              </div>

              <div className="space-y-2">
                {renewalItems.map(({ label, info }) => {
                  const isPuc = label === "PUC";
                  const rowHighlight = !info
                    ? "bg-[var(--accent-secondary)] border-[var(--border-color)]"
                    : isPuc
                      ? pucRed
                        ? "bg-rose-500/12 border-rose-500/55"
                        : pucAmber
                          ? "bg-amber-500/12 border-amber-500/55"
                          : "bg-[var(--accent-secondary)] border-[var(--border-color)]"
                      : info.tone === "danger"
                        ? "bg-rose-500/12 border-rose-500/55"
                        : info.tone === "urgent"
                          ? "bg-amber-500/12 border-amber-500/55"
                          : "bg-[var(--accent-secondary)] border-[var(--border-color)]";

                  const badgeClass = !info
                    ? "bg-[var(--accent-secondary)] text-[var(--text-muted)] border-[var(--border-color)]"
                    : isPuc
                      ? pucRed
                        ? "bg-rose-500/20 text-[#b91c1c] dark:text-red-300 border-rose-500/45 animate-pulse"
                        : pucAmber
                          ? "bg-amber-500/25 text-[#92400e] dark:text-amber-200 border-amber-500/50"
                          : "bg-[#15803d]/15 text-[#14532d] dark:text-emerald-300 border-[#15803d]/40"
                      : info.tone === "danger"
                        ? "bg-rose-500/20 text-[#b91c1c] dark:text-red-300 border-rose-500/45 animate-pulse"
                        : info.tone === "urgent"
                          ? "bg-amber-500/25 text-[#92400e] dark:text-amber-200 border-amber-500/50"
                          : info.tone === "warning"
                            ? "bg-amber-500/15 text-[#92400e] dark:text-amber-300 border-amber-500/35"
                            : "bg-[#15803d]/15 text-[#14532d] dark:text-emerald-300 border-[#15803d]/40";

                  return (
                    <Link
                      key={label}
                      href="/garage"
                      className={`px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-2 hover:brightness-105 transition-all ${rowHighlight}`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold">{label}</div>
                        <div className="text-[10px] font-semibold text-[var(--text-muted)]">
                          {info
                            ? `Valid till ${info.formattedDate}`
                            : "Tap to set expiry date"}
                        </div>
                      </div>

                      <span
                        className={`shrink-0 px-2.5 py-1 rounded-full text-[10px] font-black border tabular-nums ${badgeClass}`}
                      >
                        {info ? info.statusLabel : "Not set"}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* 6. Recent Logs Tile */}
        <div className="funky-card p-4 sm:p-5 max-w-full">
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => setLogsExpanded((prev) => !prev)}
              aria-expanded={logsExpanded}
              className="flex-1 flex items-start justify-between gap-2 text-left cursor-pointer py-0.5 min-w-0"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="font-black text-sm sm:text-base">
                    Recent Logs
                  </h2>
                  {lastFiveAddedLogs.length > 0 && (
                    <span
                      className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border tabular-nums ${
                        enhancedTheme
                          ? "bg-[#0e84eb]/12 text-[#025cbc] dark:text-[#60a5fa] border-[#0e84eb]/30"
                          : "bg-[var(--accent-secondary)] border-[var(--border-color)]"
                      }`}
                    >
                      {lastFiveAddedLogs.length}
                    </span>
                  )}
                </div>
                {!logsExpanded && (
                  <p className="text-[11px] text-[var(--text-muted)] mt-1 leading-snug break-words flex items-start gap-1.5">
                    {latestAddedLog ? (
                      <>
                        {enhancedTheme && (
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0 mt-1"
                            style={{
                              backgroundColor:
                                TELEMETRY_DOT[latestAddedLog.type] || "#6366f1",
                            }}
                          />
                        )}
                        <span>
                          Latest: {latestAddedLog.category} •{" "}
                          {latestAddedLog.date}
                          {latestAddedLog.amount > 0
                            ? ` • ₹${latestAddedLog.amount.toLocaleString()}`
                            : ""}
                        </span>
                      </>
                    ) : !user ? (
                      "Log in or create an account to check under the hood of your diagnostics."
                    ) : (
                      "No logs recorded yet"
                    )}
                  </p>
                )}
              </div>

              <div className="w-7 h-7 rounded-full bg-[var(--accent-secondary)] border border-[var(--border-color)] flex items-center justify-center shrink-0 mt-0.5">
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-200 ${
                    logsExpanded ? "rotate-180" : ""
                  }`}
                />
              </div>
            </button>

            <Link
              href={user ? "/logs" : "/"}
              title="Open Full Logs"
              aria-label="Open Full Logs"
              className="funky-btn w-8 h-8 rounded-full bg-[var(--accent-secondary)] flex items-center justify-center shrink-0 mt-0.5"
            >
              <ArrowUpRight className="w-4 h-4" />
            </Link>
          </div>

          {logsExpanded && (
            <div className="mt-3 pt-2 border-t border-[var(--border-subtle)]">
              {lastFiveAddedLogs.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-3 leading-relaxed">
                  {!user
                    ? "Log in or create an account to check under the hood of your car's diagnostics."
                    : "No telemetry logs yet. Tap + in the top bar to log fuel or care."}
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {lastFiveAddedLogs.map((item) => (
                    <div
                      key={item.id}
                      className="py-2.5 flex items-center justify-between gap-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {enhancedTheme && (
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{
                              backgroundColor:
                                TELEMETRY_DOT[item.type] || "#6366f1",
                            }}
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="font-extrabold truncate">
                            {item.category}
                            {item.calculated_mileage
                              ? ` • ${item.calculated_mileage} km/l`
                              : ""}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] truncate">
                            {item.date}
                            {item.odo_reading
                              ? ` • ${item.odo_reading.toLocaleString()} km`
                              : ""}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="font-black text-sm tabular-nums">
                          {item.amount > 0
                            ? `₹${item.amount.toLocaleString()}`
                            : "Logged"}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            handleDeleteRecent(item.id, item.category)
                          }
                          title="Delete log"
                          aria-label="Delete log"
                          className="p-1.5 rounded-full text-red-500/80 hover:text-red-500 hover:bg-red-500/15 transition cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {quickModalType && activeVehicle && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm">
          <div className="glass-modal w-full max-w-sm p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-black leading-tight">
                  {quickModalType === "wash"
                    ? "Log Vehicle Wash"
                    : "Log Periodic Service"}
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  {activeVehicle.name} • Select date &amp; optional cost
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQuickModalType(null)}
                className="funky-btn p-2 rounded-full bg-[var(--accent-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmQuickLog} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setQuickDate(getLocalDateString(0))}
                  className={`py-2 px-3 rounded-2xl text-xs font-extrabold cursor-pointer ${
                    quickDate === getLocalDateString(0)
                      ? "funky-btn-primary"
                      : "funky-btn bg-[var(--accent-secondary)]"
                  }`}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => setQuickDate(getLocalDateString(-1))}
                  className={`py-2 px-3 rounded-2xl text-xs font-extrabold cursor-pointer ${
                    quickDate === getLocalDateString(-1)
                      ? "funky-btn-primary"
                      : "funky-btn bg-[var(--accent-secondary)]"
                  }`}
                >
                  Yesterday
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold">Date</label>
                  <input
                    type="date"
                    required
                    value={quickDate}
                    max={getLocalDateString(0)}
                    onChange={(e) => setQuickDate(e.target.value)}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold">
                    Amount (₹){" "}
                    <span className="text-[var(--text-muted)] font-normal">
                      (opt)
                    </span>
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    placeholder="0"
                    value={quickAmount}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) =>
                      setQuickAmount(e.target.value.replace(/-/g, ""))
                    }
                    className={inputClass}
                  />
                </div>
              </div>

              {quickModalType === "service" && (
                <div>
                  <label className="block text-xs font-bold">
                    Odometer at Service (km)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min="0"
                    required
                    placeholder="Enter odometer in km"
                    value={quickOdo}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) =>
                      setQuickOdo(e.target.value.replace(/-/g, ""))
                    }
                    className={inputClass}
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={quickBusy}
                className="funky-btn-primary w-full py-3 rounded-full font-black text-sm cursor-pointer disabled:opacity-50"
              >
                {quickBusy
                  ? "Saving..."
                  : quickModalType === "wash"
                    ? "Save Wash Log"
                    : "Save Service Log"}
              </button>
            </form>
          </div>
        </div>
      )}

      {isOilModalOpen && activeVehicle && engineOilStatus && (
        <div
          onClick={() => setIsOilModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="glass-modal w-full max-w-sm p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-black leading-tight">
                  Engine Oil Change
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  {engineOilStatus.intervalMonths}m /{" "}
                  {engineOilStatus.intervalKm.toLocaleString()} km • Whichever
                  comes first
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsOilModalOpen(false)}
                className="funky-btn p-2 rounded-full bg-[var(--accent-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleLogOilChangeToday} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold">
                    Last Oil Date
                  </label>
                  <input
                    type="date"
                    required
                    value={oilLastDateInput}
                    max={getLocalDateString(0)}
                    onChange={(e) => setOilLastDateInput(e.target.value)}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold">
                    Last Oil Odo (km)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min="0"
                    required
                    value={oilLastOdoInput}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) =>
                      setOilLastOdoInput(e.target.value.replace(/-/g, ""))
                    }
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold">
                    Current Odo (km)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min="0"
                    required
                    value={oilTodayOdoInput}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) =>
                      setOilTodayOdoInput(e.target.value.replace(/-/g, ""))
                    }
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold">Cost (₹)</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    placeholder="0"
                    value={oilCostInput}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) =>
                      setOilCostInput(e.target.value.replace(/-/g, ""))
                    }
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="submit"
                  disabled={oilBusy}
                  className="funky-btn-primary w-full py-2.5 rounded-full font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    {oilBusy ? "Logging..." : "Log an oil change today"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleSaveLastOilBaseline}
                  className="funky-btn w-full py-2.5 rounded-full bg-[var(--accent-secondary)] font-extrabold text-xs cursor-pointer"
                >
                  Update Last Oil Date &amp; Odo
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}