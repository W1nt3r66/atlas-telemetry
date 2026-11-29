"use client";

import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from "react";
import { useApp } from "@/context/AppContext";
import { useDashboardTheme } from "@/hooks/useDashboardTheme";
import { supabase } from "@/lib/supabase";
import Link from "next/link";
import {
  Navigation,
  ExternalLink,
  Route,
  MapPin,
  LocateFixed,
  Loader2,
  X,
  Pencil,
  RotateCcw,
  ArrowUpDown,
  History,
  Plus,
  Coins,
  Crosshair,
  Trash2,
  ClipboardCheck,
  Check,
  ChevronDown,
  ShieldCheck,
  AlertTriangle,
} from "lucide-react";

interface PlaceSuggestion {
  id: string;
  title: string;
  subtitle: string;
  fullLabel: string;
  lat: number;
  lon: number;
  highway?: string;
  suggestedFare?: number;
}

interface Coords {
  lat: number;
  lon: number;
}

interface SavedRouteItem {
  id: string;
  origin: string;
  originCoords: Coords | null;
  destination: string;
  destCoords: Coords | null;
}

interface TollPlazaRecord {
  id: string;
  location_id: string;
  plaza_name: string;
  highway?: string;
  lat: number;
  lon: number;
  one_way_fare: number;
  report_count: number;
  source: "community" | "nhai";
}

interface ChecklistItem {
  id: string;
  label: string;
  checked: boolean;
  custom?: boolean;
}

interface VehicleChecklistState {
  items: ChecklistItem[];
}

const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const RECENT_ROUTES_STORAGE_KEY = "atlas_recent_routes_v1";
const NHAI_PLAZAS_CACHE_KEY = "atlas_nhai_toll_plazas_v1";
const CHECKLIST_STORAGE_KEY = "atlas_pretrip_checklist_v1";
const NHAI_PLAZAS_URL =
  "https://raw.githubusercontent.com/ForceGT/india-toll-plazas/main/data/latest.json";

const TOLL_MATCH_RADIUS_KM = 1.5;
const SAME_PLAZA_RADIUS_KM = 0.55;

function getDefaultChecklist(isTwoWheeler: boolean): ChecklistItem[] {
  if (isTwoWheeler) {
    return [
      {
        id: "psi-chain",
        label: "Tyre PSI & chain lube checked",
        checked: false,
      },
      {
        id: "helmet",
        label: "Helmet, visor & riding gear ready",
        checked: false,
      },
      {
        id: "fluids",
        label: "Engine oil & brake feel checked",
        checked: false,
      },
      {
        id: "essentials",
        label: "Water, power bank & rain layer",
        checked: false,
      },
    ];
  }
  return [
    {
      id: "psi-spare",
      label: "Tyre PSI & spare wheel checked",
      checked: false,
    },
    { id: "fastag", label: "FASTag balance topped up", checked: false },
    {
      id: "fluids",
      label: "Coolant, engine oil & wiper fluid",
      checked: false,
    },
    {
      id: "essentials",
      label: "Water, charger, torch & first-aid",
      checked: false,
    },
  ];
}

function getDocReadiness(
  insuranceExpiry?: string,
  pucExpiry?: string,
): {
  status: "ok" | "warning" | "missing";
  summary: string;
} {
  if (!insuranceExpiry && !pucExpiry) {
    return {
      status: "missing",
      summary: "Insurance & PUC dates not set in Garage",
    };
  }

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const checkDate = (raw?: string, label?: string) => {
    if (!raw) return `${label} missing`;
    const dt = new Date(`${raw}T00:00:00`);
    if (Number.isNaN(dt.getTime())) return `${label} invalid`;
    const days = Math.ceil((dt.getTime() - today.getTime()) / 86400000);
    if (days < 0) return `${label} expired`;
    if (days <= 15) return `${label} expires in ${days}d`;
    return null;
  };

  const issues = [
    checkDate(insuranceExpiry, "Insurance"),
    checkDate(pucExpiry, "PUC"),
  ].filter(Boolean);

  if (issues.length > 0) {
    return {
      status: "warning",
      summary: issues.join(" • "),
    };
  }

  return {
    status: "ok",
    summary: "Insurance & PUC valid",
  };
}

function buildLocationId(lat: number, lon: number): string {
  const latGrid = Math.round(lat * 200);
  const lonGrid = Math.round(lon * 200);
  return `TOLL_${latGrid}_${lonGrid}`;
}

function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function haversineRoadKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const straightKm = haversineKm(lat1, lon1, lat2, lon2);
  return Number((straightKm * 1.24).toFixed(1));
}

function minDistanceToPolylineKm(point: Coords, line: Coords[]): number {
  if (line.length === 0) return Infinity;
  let minDist = Infinity;
  const step = line.length > 400 ? Math.ceil(line.length / 400) : 1;
  for (let i = 0; i < line.length; i += step) {
    const d = haversineKm(point.lat, point.lon, line[i].lat, line[i].lon);
    if (d < minDist) minDist = d;
  }
  const last = line[line.length - 1];
  const dLast = haversineKm(point.lat, point.lon, last.lat, last.lon);
  if (dLast < minDist) minDist = dLast;
  return minDist;
}

function snapToNearestRoutePoint(target: Coords, line: Coords[]): Coords {
  if (line.length === 0) return target;
  let best = line[0];
  let bestDist = Infinity;
  for (const pt of line) {
    const d = haversineKm(target.lat, target.lon, pt.lat, pt.lon);
    if (d < bestDist) {
      bestDist = d;
      best = pt;
    }
  }
  return best;
}

function formatDriveDuration(totalSeconds: number): string {
  if (!totalSeconds || totalSeconds <= 0) return "";
  const totalMinutes = Math.round(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours <= 0) return `~${Math.max(1, mins)} min`;
  if (mins === 0) return `~${hours} hr`;
  return `~${hours} hr ${mins} min`;
}

function latLonToWorldPixel(lat: number, lon: number, zoom: number) {
  const scale = 256 * Math.pow(2, zoom);
  const x = ((lon + 180) / 360) * scale;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const rad = (clampedLat * Math.PI) / 180;
  const y =
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * scale;
  return { x, y };
}

function worldPixelToLatLon(
  worldX: number,
  worldY: number,
  zoom: number,
): Coords {
  const scale = 256 * Math.pow(2, zoom);
  const lon = (worldX / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * worldY) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lon };
}

function computeFitZoom(
  points: Coords[],
  width: number,
  height: number,
): number {
  if (points.length < 2) return 11;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;

  for (const pt of points) {
    if (pt.lat < minLat) minLat = pt.lat;
    if (pt.lat > maxLat) maxLat = pt.lat;
    if (pt.lon < minLon) minLon = pt.lon;
    if (pt.lon > maxLon) maxLon = pt.lon;
  }

  const latDiff = Math.max(0.015, maxLat - minLat);
  const lonDiff = Math.max(0.015, maxLon - minLon);

  for (let z = 14; z >= 4; z--) {
    const p1 = latLonToWorldPixel(maxLat, minLon, z);
    const p2 = latLonToWorldPixel(minLat, maxLon, z);
    const spanW = Math.abs(p2.x - p1.x);
    const spanH = Math.abs(p2.y - p1.y);
    if (spanW <= width * 0.68 && spanH <= height * 0.62) {
      return z;
    }
  }

  return Math.max(
    4,
    Math.min(12, Math.round(8 - Math.log2(Math.max(latDiff, lonDiff)))),
  );
}

function parseNhaiPlazaDataset(raw: unknown): TollPlazaRecord[] {
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { plazas?: unknown[] })?.plazas)
      ? (raw as { plazas: unknown[] }).plazas
      : [];

  const parsed: TollPlazaRecord[] = [];
  for (let idx = 0; idx < list.length; idx++) {
    const item = list[idx] as Record<string, unknown>;
    const lat = Number(
      item.lat ??
        item.latitude ??
        (item.coordinates as Record<string, unknown> | undefined)?.lat,
    );
    const lon = Number(
      item.lng ??
        item.lon ??
        item.longitude ??
        (item.coordinates as Record<string, unknown> | undefined)?.lng ??
        (item.coordinates as Record<string, unknown> | undefined)?.lon,
    );
    if (!lat || !lon || Number.isNaN(lat) || Number.isNaN(lon)) continue;

    const name = String(
      item.name ?? item.plaza_name ?? item.toll_name ?? "",
    ).trim();
    if (!name) continue;

    const rates = (item.rates ?? item.toll_rates ?? item) as Record<
      string,
      unknown
    >;
    const carObj = rates.car as Record<string, unknown> | number | undefined;
    const rawCarSingle =
      typeof carObj === "number"
        ? carObj
        : Number(
            carObj?.single ??
              carObj?.one_way ??
              rates.car_single ??
              rates.carSingle ??
              rates.single_car ??
              0,
          );

    const highway = String(
      item.highway ?? item.nh ?? item.highway_no ?? "",
    ).trim();

    parsed.push({
      id: `nhai-${item.id ?? idx}`,
      location_id: buildLocationId(lat, lon),
      plaza_name: name,
      highway: highway || undefined,
      lat,
      lon,
      one_way_fare: rawCarSingle > 0 ? rawCarSingle : 0,
      report_count: 1,
      source: "nhai",
    });
  }
  return parsed;
}

async function searchPlacesClient(query: string): Promise<PlaceSuggestion[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  const results: PlaceSuggestion[] = [];
  const seen = new Set<string>();

  try {
    const arcUrl = `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?SingleLine=${encodeURIComponent(
      q,
    )}&countryCode=IND&maxLocations=6&outFields=PlaceName,Place_addr,City,Region&f=pjson`;
    const arcRes = await fetch(arcUrl);
    if (arcRes.ok) {
      const arcData = await arcRes.json();
      const candidates = Array.isArray(arcData?.candidates)
        ? arcData.candidates
        : [];
      for (const c of candidates) {
        const pLon = Number(c?.location?.x);
        const pLat = Number(c?.location?.y);
        if (!pLat || !pLon) continue;

        const addrStr = String(c?.address || "");
        const parts = addrStr
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const title = c?.attributes?.PlaceName || parts[0] || q;
        const subtitle =
          parts.slice(1).join(", ") ||
          [c?.attributes?.City, c?.attributes?.Region, "India"]
            .filter(Boolean)
            .join(", ");
        const fullLabel = subtitle ? `${title}, ${subtitle}` : title;
        const key = fullLabel.toLowerCase();

        if (!seen.has(key)) {
          seen.add(key);
          results.push({
            id: `arc-${results.length}-${pLat.toFixed(4)}`,
            title,
            subtitle,
            fullLabel,
            lat: pLat,
            lon: pLon,
          });
        }
      }
    }
  } catch {
    // Fall through to Open-Meteo
  }

  if (results.length < 4) {
    try {
      const omUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
        q,
      )}&count=5&language=en&format=json`;
      const omRes = await fetch(omUrl);
      if (omRes.ok) {
        const omData = await omRes.json();
        const items = Array.isArray(omData?.results) ? omData.results : [];
        for (const item of items) {
          const pLat = Number(item.latitude);
          const pLon = Number(item.longitude);
          if (!pLat || !pLon) continue;
          const title = item.name || q;
          const subtitle = [item.admin2, item.admin1, item.country]
            .filter(Boolean)
            .join(", ");
          const fullLabel = subtitle ? `${title}, ${subtitle}` : title;
          const key = fullLabel.toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            results.push({
              id: `om-${item.id || results.length}`,
              title,
              subtitle,
              fullLabel,
              lat: pLat,
              lon: pLon,
            });
          }
        }
      }
    } catch {
      // Ignore
    }
  }

  return results.slice(0, 6);
}

export default function TripCalculatorPage() {
  const { user, activeVehicle, logs, theme } = useApp();
  const { enhancedTheme } = useDashboardTheme();

  const isFourWheeler = activeVehicle?.wheeler_type !== "2-Wheeler";
  const isTwoWheeler = activeVehicle?.wheeler_type === "2-Wheeler";

  const [origin, setOrigin] = useState("");
  const [originCoords, setOriginCoords] = useState<Coords | null>(null);
  const [originSuggestions, setOriginSuggestions] = useState<PlaceSuggestion[]>(
    [],
  );
  const [showOriginDropdown, setShowOriginDropdown] = useState(false);
  const [loadingOriginSug, setLoadingOriginSug] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);

  const [destination, setDestination] = useState("");
  const [destCoords, setDestCoords] = useState<Coords | null>(null);
  const [destSuggestions, setDestSuggestions] = useState<PlaceSuggestion[]>([]);
  const [showDestDropdown, setShowDestDropdown] = useState(false);
  const [loadingDestSug, setLoadingDestSug] = useState(false);

  const [fuelPrice, setFuelPrice] = useState("");
  const [isEditingFuelPrice, setIsEditingFuelPrice] = useState(false);
  const [roundTrip, setRoundTrip] = useState(false);
  const [recentRoutes, setRecentRoutes] = useState<SavedRouteItem[]>([]);

  const [checklistOpen, setChecklistOpen] = useState(false);
  const [checklistItems, setChecklistItems] = useState<ChecklistItem[]>(() =>
    getDefaultChecklist(false),
  );
  const [newCheckLabel, setNewCheckLabel] = useState("");

  const [communityTolls, setCommunityTolls] = useState<TollPlazaRecord[]>([]);
  const [nhaiTolls, setNhaiTolls] = useState<TollPlazaRecord[]>([]);
  const [avoidedTollIds, setAvoidedTollIds] = useState<string[]>([]);
  const [isTollModalOpen, setIsTollModalOpen] = useState(false);
  const [isPinningTollOnMap, setIsPinningTollOnMap] = useState(false);
  const [tollPlazaName, setTollPlazaName] = useState("");
  const [tollHighway, setTollHighway] = useState("");
  const [tollCoords, setTollCoords] = useState<Coords | null>(null);
  const [tollSuggestions, setTollSuggestions] = useState<PlaceSuggestion[]>([]);
  const [showTollDropdown, setShowTollDropdown] = useState(false);
  const [tollOneWayFare, setTollOneWayFare] = useState("");
  const [savingToll, setSavingToll] = useState(false);
  const [tollStatusMsg, setTollStatusMsg] = useState<string | null>(null);

  const [oneWayKm, setOneWayKm] = useState<number>(0);
  const [oneWayDurationSec, setOneWayDurationSec] = useState<number>(0);
  const [routeLine, setRouteLine] = useState<Coords[]>([]);
  const [mapPan, setMapPan] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const originWrapRef = useRef<HTMLDivElement | null>(null);
  const destWrapRef = useRef<HTMLDivElement | null>(null);
  const tollWrapRef = useRef<HTMLDivElement | null>(null);
  const fuelInputRef = useRef<HTMLInputElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapDragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const checklistStorageKeyId = activeVehicle?.id || "default-vehicle";

  useEffect(() => {
    try {
      const rawMap = JSON.parse(
        localStorage.getItem(CHECKLIST_STORAGE_KEY) || "{}",
      ) as Record<string, VehicleChecklistState>;
      const saved = rawMap[checklistStorageKeyId];
      if (saved && Array.isArray(saved.items) && saved.items.length > 0) {
        setChecklistItems(saved.items);
      } else {
        setChecklistItems(getDefaultChecklist(isTwoWheeler));
      }
    } catch {
      setChecklistItems(getDefaultChecklist(isTwoWheeler));
    }
  }, [checklistStorageKeyId, isTwoWheeler]);

  const persistChecklist = useCallback(
    (nextItems: ChecklistItem[]) => {
      setChecklistItems(nextItems);
      try {
        const rawMap = JSON.parse(
          localStorage.getItem(CHECKLIST_STORAGE_KEY) || "{}",
        ) as Record<string, VehicleChecklistState>;
        rawMap[checklistStorageKeyId] = { items: nextItems };
        localStorage.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(rawMap));
      } catch {
        // Ignore storage errors
      }
    },
    [checklistStorageKeyId],
  );

  const handleToggleChecklistItem = (id: string) => {
    persistChecklist(
      checklistItems.map((item) =>
        item.id === id ? { ...item, checked: !item.checked } : item,
      ),
    );
  };

  const handleAddChecklistItem = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newCheckLabel.trim();
    if (!label) return;
    persistChecklist([
      ...checklistItems,
      { id: `chk-${Date.now()}`, label, checked: false, custom: true },
    ]);
    setNewCheckLabel("");
  };

  const handleRemoveChecklistItem = (id: string) => {
    persistChecklist(checklistItems.filter((item) => item.id !== id));
  };

  const handleResetChecklist = () => {
    persistChecklist(
      checklistItems.map((item) => ({ ...item, checked: false })),
    );
  };

  const docReadiness = useMemo(
    () =>
      getDocReadiness(
        activeVehicle?.insurance_expiry,
        activeVehicle?.puc_expiry,
      ),
    [activeVehicle?.insurance_expiry, activeVehicle?.puc_expiry],
  );

  const fetchSharedTolls = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from("toll_plazas")
      .select(
        "id, location_id, plaza_name, highway, lat, lon, one_way_fare, report_count",
      );
    if (!error && Array.isArray(data)) {
      setCommunityTolls(
        data.map((row) => {
          const lat = Number(row.lat);
          const lon = Number(row.lon);
          return {
            id: String(row.id),
            location_id: row.location_id
              ? String(row.location_id)
              : buildLocationId(lat, lon),
            plaza_name: String(row.plaza_name || "Toll Plaza"),
            highway: row.highway ? String(row.highway) : undefined,
            lat,
            lon,
            one_way_fare: Number(row.one_way_fare || 0),
            report_count: Number(row.report_count || 1),
            source: "community",
          };
        }),
      );
    }
  }, []);

  useEffect(() => {
    void fetchSharedTolls();
  }, [fetchSharedTolls]);

  useEffect(() => {
    let active = true;
    const loadNhaiPlazas = async () => {
      try {
        const cachedRaw = localStorage.getItem(NHAI_PLAZAS_CACHE_KEY);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw) as {
            ts: number;
            items: TollPlazaRecord[];
          };
          if (
            Array.isArray(cached?.items) &&
            cached.items.length > 0 &&
            Date.now() - cached.ts < 7 * 24 * 60 * 60 * 1000
          ) {
            if (active) setNhaiTolls(cached.items);
            return;
          }
        }
      } catch {
        // Ignore cache error
      }

      try {
        const res = await fetch(NHAI_PLAZAS_URL);
        if (!res.ok) return;
        const json = await res.json();
        const parsed = parseNhaiPlazaDataset(json);
        if (parsed.length > 0 && active) {
          setNhaiTolls(parsed);
          try {
            localStorage.setItem(
              NHAI_PLAZAS_CACHE_KEY,
              JSON.stringify({ ts: Date.now(), items: parsed }),
            );
          } catch {
            // Ignore storage quota error
          }
        }
      } catch {
        // Network unavailable — communityTolls still work
      }
    };

    void loadNhaiPlazas();
    return () => {
      active = false;
    };
  }, []);

  const mergedTollCatalog = useMemo(() => {
    const byLoc = new Map<string, TollPlazaRecord>();

    for (const item of nhaiTolls) {
      if (item.one_way_fare > 0) {
        byLoc.set(item.location_id, item);
      }
    }

    for (const comm of communityTolls) {
      const existing = byLoc.get(comm.location_id);
      byLoc.set(comm.location_id, {
        ...comm,
        highway: comm.highway || existing?.highway,
      });
    }

    return Array.from(byLoc.values());
  }, [nhaiTolls, communityTolls]);

  useEffect(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem(RECENT_ROUTES_STORAGE_KEY) || "[]",
      );
      if (Array.isArray(saved)) {
        setRecentRoutes(saved.slice(0, 3));
      }
    } catch {
      // Ignore malformed storage
    }
  }, []);

  const recordRecentRoute = useCallback(
    (
      nextOrigin: string,
      nextOriginCoords: Coords | null,
      nextDest: string,
      nextDestCoords: Coords | null,
    ) => {
      const o = nextOrigin.trim();
      const d = nextDest.trim();
      if (!o || !d) return;

      setRecentRoutes((prev) => {
        const deduped = prev.filter(
          (item) =>
            !(
              item.origin.toLowerCase() === o.toLowerCase() &&
              item.destination.toLowerCase() === d.toLowerCase()
            ),
        );
        const updated: SavedRouteItem[] = [
          {
            id: `${o.toLowerCase()}-${d.toLowerCase()}`,
            origin: o,
            originCoords: nextOriginCoords,
            destination: d,
            destCoords: nextDestCoords,
          },
          ...deduped,
        ].slice(0, 3);

        try {
          localStorage.setItem(
            RECENT_ROUTES_STORAGE_KEY,
            JSON.stringify(updated),
          );
        } catch {
          // Ignore storage quota errors
        }
        return updated;
      });
    },
    [],
  );

  const vehicleFuelLogs = activeVehicle
    ? [...logs]
        .filter(
          (l) =>
            l.vehicle_id === activeVehicle.id &&
            l.type === "fuel" &&
            Number(l.amount) > 0 &&
            Number(l.fuel_liters || 0) > 0,
        )
        .sort((a, b) => {
          const dateCmp = String(b.date || "").localeCompare(
            String(a.date || ""),
          );
          if (dateCmp !== 0) return dateCmp;
          return Number(b.odo_reading || 0) - Number(a.odo_reading || 0);
        })
    : [];

  const latestFuelLog = vehicleFuelLogs[0] || null;
  const lastLoggedFuelRate = latestFuelLog
    ? Number(
        (
          Number(latestFuelLog.amount) / Number(latestFuelLog.fuel_liters)
        ).toFixed(2),
      )
    : null;

  useEffect(() => {
    if (!user) {
      setOrigin("");
      setOriginCoords(null);
      setDestination("");
      setDestCoords(null);
      setFuelPrice("");
      setIsEditingFuelPrice(false);
      setRoundTrip(false);
      setAvoidedTollIds([]);
      setOneWayKm(0);
      setOneWayDurationSec(0);
      setRouteLine([]);
      setMapPan({ x: 0, y: 0 });
      setErrorMsg("");
      return;
    }

    if (!isEditingFuelPrice) {
      if (lastLoggedFuelRate !== null) {
        setFuelPrice(lastLoggedFuelRate.toFixed(2));
      } else {
        setFuelPrice("");
      }
    }
  }, [user, activeVehicle?.id, lastLoggedFuelRate, isEditingFuelPrice]);

  useEffect(() => {
    if (!origin.trim() && !destination.trim()) {
      setAvoidedTollIds([]);
      setOneWayKm(0);
      setOneWayDurationSec(0);
      setRouteLine([]);
      setMapPan({ x: 0, y: 0 });
    }
  }, [origin, destination]);

  useEffect(() => {
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (originWrapRef.current && !originWrapRef.current.contains(target)) {
        setShowOriginDropdown(false);
      }
      if (destWrapRef.current && !destWrapRef.current.contains(target)) {
        setShowDestDropdown(false);
      }
      if (tollWrapRef.current && !tollWrapRef.current.contains(target)) {
        setShowTollDropdown(false);
      }
    };
    document.addEventListener("pointerdown", handleOutside);
    return () => document.removeEventListener("pointerdown", handleOutside);
  }, []);

  useEffect(() => {
    const q = origin.trim();
    if (q.length < 2 || originCoords !== null) {
      setOriginSuggestions([]);
      return;
    }

    const timer = setTimeout(async () => {
      setLoadingOriginSug(true);
      const list = await searchPlacesClient(q);
      setOriginSuggestions(list);
      setShowOriginDropdown(list.length > 0);
      setLoadingOriginSug(false);
    }, 240);

    return () => clearTimeout(timer);
  }, [origin, originCoords]);

  useEffect(() => {
    const q = destination.trim();
    if (q.length < 2 || destCoords !== null) {
      setDestSuggestions([]);
      return;
    }

    const timer = setTimeout(async () => {
      setLoadingDestSug(true);
      const list = await searchPlacesClient(q);
      setDestSuggestions(list);
      setShowDestDropdown(list.length > 0);
      setLoadingDestSug(false);
    }, 240);

    return () => clearTimeout(timer);
  }, [destination, destCoords]);

  useEffect(() => {
    const q = tollPlazaName.trim().toLowerCase();
    if (!isTollModalOpen || q.length < 2) {
      setTollSuggestions([]);
      return;
    }

    const activeLine =
      routeLine.length >= 2
        ? routeLine
        : originCoords && destCoords
          ? [originCoords, destCoords]
          : [];

    const allKnown = [...communityTolls, ...nhaiTolls];
    const seenLoc = new Set<string>();
    const matches: { item: PlaceSuggestion; dist: number }[] = [];

    for (const p of allKnown) {
      if (seenLoc.has(p.location_id)) continue;
      const nameMatch = p.plaza_name.toLowerCase().includes(q);
      const hwMatch = p.highway ? p.highway.toLowerCase().includes(q) : false;
      if (!nameMatch && !hwMatch) continue;

      seenLoc.add(p.location_id);
      const dist =
        activeLine.length > 0
          ? minDistanceToPolylineKm({ lat: p.lat, lon: p.lon }, activeLine)
          : 9999;

      matches.push({
        dist,
        item: {
          id: p.location_id,
          title: p.plaza_name,
          subtitle: `${p.highway ? `${p.highway} • ` : ""}${
            p.one_way_fare > 0
              ? `₹${p.one_way_fare} one-way`
              : "Tap to set fare"
          }${dist < 25 ? ` • ${dist.toFixed(1)} km from route` : ""}`,
          fullLabel: p.plaza_name,
          lat: p.lat,
          lon: p.lon,
          highway: p.highway,
          suggestedFare: p.one_way_fare > 0 ? p.one_way_fare : undefined,
        },
      });
    }

    matches.sort((a, b) => a.dist - b.dist);
    const ranked = matches.slice(0, 6).map((m) => m.item);
    setTollSuggestions(ranked);
    setShowTollDropdown(ranked.length > 0);
  }, [
    tollPlazaName,
    isTollModalOpen,
    communityTolls,
    nhaiTolls,
    routeLine,
    originCoords,
    destCoords,
  ]);

  const handleEnableManualFuelEdit = () => {
    setIsEditingFuelPrice(true);
    setTimeout(() => {
      fuelInputRef.current?.focus();
      fuelInputRef.current?.select();
    }, 20);
  };

  const handleResetToLastFuelRate = () => {
    setIsEditingFuelPrice(false);
    if (lastLoggedFuelRate !== null) {
      setFuelPrice(lastLoggedFuelRate.toFixed(2));
    } else {
      setFuelPrice("");
    }
  };

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      setErrorMsg("GPS location is not supported on this browser.");
      return;
    }
    setLocatingGps(true);
    setErrorMsg("");

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        try {
          const revRes = await fetch(
            `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=en`,
          );
          const revData = await revRes.json();
          const title =
            revData?.locality || revData?.city || "Current GPS Location";
          const subtitle = [
            revData?.city && revData.city !== title ? revData.city : null,
            revData?.principalSubdivision,
          ]
            .filter(Boolean)
            .join(", ");
          setOrigin(subtitle ? `${title}, ${subtitle}` : title);
          setOriginCoords({ lat: latitude, lon: longitude });
          setShowOriginDropdown(false);
        } catch {
          setOrigin(`${latitude.toFixed(4)}, ${longitude.toFixed(4)}`);
          setOriginCoords({ lat: latitude, lon: longitude });
        } finally {
          setLocatingGps(false);
        }
      },
      () => {
        setLocatingGps(false);
        setErrorMsg(
          "Location permission denied. Type a start location instead.",
        );
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const vehicleMileages = activeVehicle
    ? logs
        .filter(
          (l) => l.vehicle_id === activeVehicle.id && l.calculated_mileage,
        )
        .map((l) => Number(l.calculated_mileage))
    : [];

  const avgMileage =
    vehicleMileages.length > 0
      ? Number(
          (
            vehicleMileages.reduce((a, b) => a + b, 0) / vehicleMileages.length
          ).toFixed(2),
        )
      : 0;

  const runRouteCalculation = useCallback(
    async (
      rawOrigin: string,
      rawOriginCoords: Coords | null,
      rawDest: string,
      rawDestCoords: Coords | null,
    ) => {
      if (!rawOrigin.trim() || !rawDest.trim()) return;
      setLoading(true);
      setErrorMsg("");
      setShowOriginDropdown(false);
      setShowDestDropdown(false);
      setIsPinningTollOnMap(false);
      setAvoidedTollIds([]);
      setMapPan({ x: 0, y: 0 });

      try {
        let p1 = rawOriginCoords;
        let p2 = rawDestCoords;

        if (!p1) {
          const list1 = await searchPlacesClient(rawOrigin);
          if (list1[0]) p1 = { lat: list1[0].lat, lon: list1[0].lon };
        }
        if (!p2) {
          const list2 = await searchPlacesClient(rawDest);
          if (list2[0]) p2 = { lat: list2[0].lat, lon: list2[0].lon };
        }

        if (!p1 || !p2) {
          setErrorMsg(
            "Could not locate one of those places. Pick a suggestion from the list.",
          );
          setLoading(false);
          return;
        }

        recordRecentRoute(rawOrigin, p1, rawDest, p2);

        try {
          const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${p1.lon},${p1.lat};${p2.lon},${p2.lat}?overview=full&geometries=geojson`;
          const routeRes = await fetch(osrmUrl);
          const routeData = await routeRes.json();
          const routeObj = routeData?.routes?.[0];

          if (routeObj?.distance) {
            const distKm = Number((routeObj.distance / 1000).toFixed(1));
            setOneWayKm(distKm);
            setOneWayDurationSec(
              typeof routeObj?.duration === "number" && routeObj.duration > 0
                ? routeObj.duration
                : Math.round((distKm / 45) * 3600),
            );
            const coords: Coords[] = Array.isArray(
              routeObj?.geometry?.coordinates,
            )
              ? routeObj.geometry.coordinates.map(
                  ([lon, lat]: [number, number]) => ({
                    lat,
                    lon,
                  }),
                )
              : [p1, p2];
            setRouteLine(coords);
            setLoading(false);
            return;
          }
        } catch {
          // Fallback to road-adjusted distance if OSRM is unreachable
        }

        const fallbackKm = haversineRoadKm(p1.lat, p1.lon, p2.lat, p2.lon);
        setOneWayKm(fallbackKm);
        setOneWayDurationSec(Math.round((fallbackKm / 45) * 3600));
        setRouteLine([p1, p2]);
      } catch {
        setErrorMsg("Route lookup failed. Please try again.");
      }
      setLoading(false);
    },
    [recordRecentRoute],
  );

  const handleApplySavedRoute = (item: SavedRouteItem) => {
    setOrigin(item.origin);
    setOriginCoords(item.originCoords);
    setDestination(item.destination);
    setDestCoords(item.destCoords);
    void runRouteCalculation(
      item.origin,
      item.originCoords,
      item.destination,
      item.destCoords,
    );
  };

  const calculateRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    await runRouteCalculation(origin, originCoords, destination, destCoords);
  };

  const handleSwapLocations = () => {
    if (!origin && !destination && !originCoords && !destCoords) return;

    const nextOrigin = destination;
    const nextOriginCoords = destCoords;
    const nextDest = origin;
    const nextDestCoords = originCoords;
    const hadActiveRoute = oneWayKm > 0 || routeLine.length >= 2;

    setOrigin(nextOrigin);
    setOriginCoords(nextOriginCoords);
    setDestination(nextDest);
    setDestCoords(nextDestCoords);
    setOriginSuggestions([]);
    setDestSuggestions([]);
    setShowOriginDropdown(false);
    setShowDestDropdown(false);
    setErrorMsg("");

    if (hadActiveRoute && nextOrigin.trim() && nextDest.trim()) {
      void runRouteCalculation(
        nextOrigin,
        nextOriginCoords,
        nextDest,
        nextDestCoords,
      );
    }
  };

  const handleClearRoute = () => {
    setOrigin("");
    setOriginCoords(null);
    setOriginSuggestions([]);
    setShowOriginDropdown(false);
    setDestination("");
    setDestCoords(null);
    setDestSuggestions([]);
    setShowDestDropdown(false);
    setAvoidedTollIds([]);
    setOneWayKm(0);
    setOneWayDurationSec(0);
    setRouteLine([]);
    setTollCoords(null);
    setIsPinningTollOnMap(false);
    setMapPan({ x: 0, y: 0 });
    setErrorMsg("");
  };

  const handleAvoidTollForTrip = (locationId: string) => {
    setAvoidedTollIds((prev) =>
      prev.includes(locationId) ? prev : [...prev, locationId],
    );
  };

  const handleRestoreTollForTrip = (locationId: string) => {
    setAvoidedTollIds((prev) => prev.filter((id) => id !== locationId));
  };

  const openTollModal = (presetPlaza?: TollPlazaRecord) => {
    setIsPinningTollOnMap(false);
    if (presetPlaza) {
      setTollPlazaName(presetPlaza.plaza_name);
      setTollHighway(presetPlaza.highway || "");
      setTollCoords({ lat: presetPlaza.lat, lon: presetPlaza.lon });
      setTollOneWayFare(
        presetPlaza.one_way_fare > 0 ? String(presetPlaza.one_way_fare) : "",
      );
    } else {
      setTollPlazaName("");
      setTollHighway("");
      setTollCoords(null);
      setTollOneWayFare("");
    }
    setTollStatusMsg(null);
    setIsTollModalOpen(true);
  };

  const startPinningTollOnMap = () => {
    setIsTollModalOpen(false);
    setIsPinningTollOnMap(true);
  };

  const handleSaveTollPlaza = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !user || savingToll) return;

    const fare = Number(tollOneWayFare);
    if (Number.isNaN(fare) || fare <= 0) {
      setTollStatusMsg("Enter a valid one-way toll fare in ₹.");
      return;
    }

    setSavingToll(true);
    setTollStatusMsg(null);

    try {
      const activeLine =
        routeLine.length >= 2
          ? routeLine
          : originCoords && destCoords
            ? [originCoords, destCoords]
            : [];

      let resolvedCoords = tollCoords;
      let resolvedName = tollPlazaName.trim();
      let resolvedHighway = tollHighway.trim();

      if (!resolvedCoords && resolvedName) {
        const q = resolvedName.toLowerCase();
        const datasetMatch = [...communityTolls, ...nhaiTolls].find((p) =>
          p.plaza_name.toLowerCase().includes(q),
        );
        if (datasetMatch) {
          resolvedCoords = { lat: datasetMatch.lat, lon: datasetMatch.lon };
          resolvedName = datasetMatch.plaza_name;
          resolvedHighway = resolvedHighway || datasetMatch.highway || "";
        }
      }

      if (!resolvedCoords && activeLine.length > 0) {
        resolvedCoords = activeLine[Math.floor(activeLine.length / 2)];
      }

      if (!resolvedCoords) {
        setTollStatusMsg(
          "Pick a toll plaza from the list or pin its location on the route map.",
        );
        setSavingToll(false);
        return;
      }

      const snappedCoords =
        activeLine.length > 0 &&
        minDistanceToPolylineKm(resolvedCoords, activeLine) <=
          TOLL_MATCH_RADIUS_KM
          ? snapToNearestRoutePoint(resolvedCoords, activeLine)
          : resolvedCoords;

      const locationId = buildLocationId(snappedCoords.lat, snappedCoords.lon);

      if (!resolvedName) {
        resolvedName = resolvedHighway
          ? `Toll Plaza (${resolvedHighway})`
          : `Toll Plaza @ ${snappedCoords.lat.toFixed(3)}, ${snappedCoords.lon.toFixed(3)}`;
      }

      const existing = communityTolls.find(
        (t) =>
          t.location_id === locationId ||
          haversineKm(t.lat, t.lon, snappedCoords.lat, snappedCoords.lon) <=
            SAME_PLAZA_RADIUS_KM,
      );

      if (existing) {
        const nextCount = existing.report_count + 1;
        const avgFare = Number(
          (
            (existing.one_way_fare * existing.report_count + fare) /
            nextCount
          ).toFixed(0),
        );
        const { error } = await supabase
          .from("toll_plazas")
          .update({
            location_id: existing.location_id || locationId,
            plaza_name: existing.plaza_name,
            highway: existing.highway || resolvedHighway || null,
            one_way_fare: avgFare,
            report_count: nextCount,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existing.id);

        if (error) {
          setTollStatusMsg(error.message);
          setSavingToll(false);
          return;
        }
      } else {
        const { error } = await supabase.from("toll_plazas").insert({
          location_id: locationId,
          plaza_name: resolvedName,
          highway: resolvedHighway || null,
          lat: snappedCoords.lat,
          lon: snappedCoords.lon,
          one_way_fare: fare,
          report_count: 1,
        });

        if (error) {
          setTollStatusMsg(error.message);
          setSavingToll(false);
          return;
        }
      }

      await fetchSharedTolls();
      setSavingToll(false);
      setTollCoords(null);
      setIsTollModalOpen(false);
    } catch {
      setTollStatusMsg("Could not save toll plaza.");
      setSavingToll(false);
    }
  };

  const totalDistance =
    oneWayKm > 0 ? (roundTrip ? oneWayKm * 2 : oneWayKm) : 0;
  const totalDurationLabel =
    oneWayDurationSec > 0
      ? formatDriveDuration(
          roundTrip ? oneWayDurationSec * 2 : oneWayDurationSec,
        )
      : "";
  const fuelNeeded =
    totalDistance > 0 && avgMileage > 0 ? totalDistance / avgMileage : 0;
  const numericFuelPrice = Math.max(0, Number(fuelPrice) || 0);
  const fuelCost =
    fuelNeeded > 0 && numericFuelPrice > 0 ? fuelNeeded * numericFuelPrice : 0;

  const detectedRouteTolls = useMemo(() => {
    if (!isFourWheeler || totalDistance <= 0) return [];
    const activeLine =
      routeLine.length >= 2
        ? routeLine
        : originCoords && destCoords
          ? [originCoords, destCoords]
          : [];
    if (activeLine.length === 0) return [];

    return mergedTollCatalog
      .map((plaza) => {
        const distToRouteKm = minDistanceToPolylineKm(
          { lat: plaza.lat, lon: plaza.lon },
          activeLine,
        );
        const tripFare = roundTrip
          ? plaza.one_way_fare + plaza.one_way_fare / 2
          : plaza.one_way_fare;
        return {
          ...plaza,
          distToRouteKm,
          tripFare,
        };
      })
      .filter((t) => t.distToRouteKm <= TOLL_MATCH_RADIUS_KM)
      .sort((a, b) => a.distToRouteKm - b.distToRouteKm);
  }, [
    isFourWheeler,
    totalDistance,
    routeLine,
    originCoords,
    destCoords,
    mergedTollCatalog,
    roundTrip,
  ]);

  const activeTripTolls = useMemo(
    () =>
      detectedRouteTolls.filter((t) => !avoidedTollIds.includes(t.location_id)),
    [detectedRouteTolls, avoidedTollIds],
  );

  const avoidedTripTolls = useMemo(
    () =>
      detectedRouteTolls.filter((t) => avoidedTollIds.includes(t.location_id)),
    [detectedRouteTolls, avoidedTollIds],
  );

  const totalTollCost = useMemo(
    () => activeTripTolls.reduce((sum, t) => sum + t.tripFare, 0),
    [activeTripTolls],
  );

  const estimatedCost = fuelCost + (isFourWheeler ? totalTollCost : 0);

  const mapsUrl =
    origin.trim() && destination.trim()
      ? `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(
          origin,
        )}&destination=${encodeURIComponent(destination)}&travelmode=driving`
      : "https://www.google.com/maps";

  const inputClass =
    "w-full mt-1.5 px-3.5 py-2.5 pr-9 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] text-[16px] sm:text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#0e84eb]/40";

  const canEditFuel = isEditingFuelPrice || lastLoggedFuelRate === null;

  const mapViewWidth = 560;
  const mapViewHeight = 250;

  const mapData = useMemo(() => {
    const activePoints =
      routeLine.length >= 2
        ? routeLine
        : originCoords && destCoords
          ? [originCoords, destCoords]
          : originCoords
            ? [originCoords]
            : destCoords
              ? [destCoords]
              : [{ lat: 22.0667, lon: 87.9258 }];

    const zoom = computeFitZoom(activePoints, mapViewWidth, mapViewHeight);

    const worldPts = activePoints.map((pt) =>
      latLonToWorldPixel(pt.lat, pt.lon, zoom),
    );
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const wp of worldPts) {
      if (wp.x < minX) minX = wp.x;
      if (wp.x > maxX) maxX = wp.x;
      if (wp.y < minY) minY = wp.y;
      if (wp.y > maxY) maxY = wp.y;
    }

    const centerWorldX = (minX + maxX) / 2 - mapPan.x;
    const centerWorldY = (minY + maxY) / 2 - mapPan.y;

    const toScreen = (lat: number, lon: number) => {
      const wp = latLonToWorldPixel(lat, lon, zoom);
      return {
        x: wp.x - centerWorldX + mapViewWidth / 2,
        y: wp.y - centerWorldY + mapViewHeight / 2,
      };
    };

    const startScreen =
      routeLine.length >= 2
        ? toScreen(routeLine[0].lat, routeLine[0].lon)
        : originCoords
          ? toScreen(originCoords.lat, originCoords.lon)
          : null;

    const endScreen =
      routeLine.length >= 2
        ? toScreen(
            routeLine[routeLine.length - 1].lat,
            routeLine[routeLine.length - 1].lon,
          )
        : destCoords
          ? toScreen(destCoords.lat, destCoords.lon)
          : null;

    const tollScreens = activeTripTolls.map((t) => ({
      ...t,
      screen: toScreen(t.lat, t.lon),
    }));

    const draftTollScreen = tollCoords
      ? toScreen(tollCoords.lat, tollCoords.lon)
      : null;

    const screenPoints =
      routeLine.length >= 2
        ? routeLine.map((pt) => toScreen(pt.lat, pt.lon))
        : startScreen && endScreen
          ? [startScreen, endScreen]
          : [];

    const polylinePath =
      screenPoints.length >= 2
        ? screenPoints
            .map(
              (pt, idx) =>
                `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`,
            )
            .join(" ")
        : "";

    const returnPoints =
      screenPoints.length >= 2 && roundTrip
        ? [...screenPoints].reverse().map((pt, idx, arr) => {
            if (idx === 0 || idx === arr.length - 1) return pt;
            const prev = arr[idx - 1];
            const next = arr[idx + 1];
            const dx = next.x - prev.x;
            const dy = next.y - prev.y;
            const len = Math.hypot(dx, dy) || 1;
            const nx = -dy / len;
            const ny = dx / len;
            return {
              x: pt.x + nx * 4.5,
              y: pt.y + ny * 4.5,
            };
          })
        : [];

    const returnPolylinePath =
      returnPoints.length >= 2
        ? returnPoints
            .map(
              (pt, idx) =>
                `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`,
            )
            .join(" ")
        : "";

    const tileSize = 256;
    const numTiles = Math.pow(2, zoom);
    const topLeftWorldX = centerWorldX - mapViewWidth / 2;
    const topLeftWorldY = centerWorldY - mapViewHeight / 2;

    const startTileX = Math.floor(topLeftWorldX / tileSize);
    const endTileX = Math.floor((topLeftWorldX + mapViewWidth) / tileSize);
    const startTileY = Math.floor(topLeftWorldY / tileSize);
    const endTileY = Math.floor((topLeftWorldY + mapViewHeight) / tileSize);

    const tiles: {
      key: string;
      url: string;
      left: number;
      top: number;
    }[] = [];

    for (let tx = startTileX; tx <= endTileX; tx++) {
      for (let ty = startTileY; ty <= endTileY; ty++) {
        if (ty < 0 || ty >= numTiles) continue;
        const wrappedX = ((tx % numTiles) + numTiles) % numTiles;
        const url = OSM_TILE_URL.replace("{z}", String(zoom))
          .replace("{x}", String(wrappedX))
          .replace("{y}", String(ty));

        tiles.push({
          key: `${zoom}-${wrappedX}-${ty}`,
          url,
          left: tx * tileSize - topLeftWorldX,
          top: ty * tileSize - topLeftWorldY,
        });
      }
    }

    return {
      zoom,
      centerWorldX,
      centerWorldY,
      tiles,
      polylinePath,
      returnPolylinePath,
      startScreen,
      endScreen,
      tollScreens,
      draftTollScreen,
      hasRoute: screenPoints.length >= 2 && totalDistance > 0,
    };
  }, [
    routeLine,
    originCoords,
    destCoords,
    mapPan,
    totalDistance,
    roundTrip,
    activeTripTolls,
    tollCoords,
  ]);

  const handleMapPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    mapDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: mapPan.x,
      origY: mapPan.y,
      moved: false,
    };
  };

  const handleMapPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!mapDragRef.current) return;
    const dx = e.clientX - mapDragRef.current.startX;
    const dy = e.clientY - mapDragRef.current.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      mapDragRef.current.moved = true;
    }
    setMapPan({
      x: mapDragRef.current.origX + dx,
      y: mapDragRef.current.origY + dy,
    });
  };

  const handleMapPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const wasTap = mapDragRef.current && !mapDragRef.current.moved;
    mapDragRef.current = null;

    if (wasTap && isPinningTollOnMap && mapContainerRef.current) {
      const rect = mapContainerRef.current.getBoundingClientRect();
      const normX = ((e.clientX - rect.left) / rect.width) * mapViewWidth;
      const normY = ((e.clientY - rect.top) / rect.height) * mapViewHeight;

      const worldX = mapData.centerWorldX - mapViewWidth / 2 + normX;
      const worldY = mapData.centerWorldY - mapViewHeight / 2 + normY;
      const tappedCoords = worldPixelToLatLon(worldX, worldY, mapData.zoom);

      const activeLine =
        routeLine.length >= 2
          ? routeLine
          : originCoords && destCoords
            ? [originCoords, destCoords]
            : [];

      const snapped =
        activeLine.length > 0
          ? snapToNearestRoutePoint(tappedCoords, activeLine)
          : tappedCoords;

      setTollCoords(snapped);
      setIsPinningTollOnMap(false);
      setIsTollModalOpen(true);
    }
  };

  const totalChecklistCount = checklistItems.length + 1;
  const completedChecklistCount =
    checklistItems.filter((i) => i.checked).length +
    (docReadiness.status === "ok" ? 1 : 0);

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div>
        <h1 className="text-2xl font-black">Route Strategy Calculator</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Calculated using{" "}
          {activeVehicle ? `${activeVehicle.name}'s` : "your vehicle’s"} logged
          mileage ({avgMileage} km/l)
        </p>
      </div>

      {/* 1. MAP */}
      <div className="funky-card p-5 space-y-3">
        <div className="flex items-center justify-between gap-2 text-xs font-extrabold">
          <span className="flex items-center gap-1.5">
            <Route className="w-4 h-4" /> Route Telemetry Trace
          </span>
          <span className="px-2.5 py-0.5 rounded-full bg-[var(--accent-secondary)] border border-[var(--border-color)] tabular-nums">
            {roundTrip ? "Round-Trip" : "One-Way"} • {totalDistance.toFixed(1)}{" "}
            km
            {totalDurationLabel ? ` • ${totalDurationLabel}` : ""}
          </span>
        </div>

        <div
          ref={mapContainerRef}
          onPointerDown={handleMapPointerDown}
          onPointerMove={handleMapPointerMove}
          onPointerUp={handleMapPointerUp}
          onPointerCancel={() => {
            mapDragRef.current = null;
          }}
          className={`relative w-full h-56 sm:h-64 rounded-2xl overflow-hidden border bg-[var(--accent-secondary)] select-none touch-none ${
            isPinningTollOnMap
              ? "border-2 border-rose-500 cursor-crosshair ring-2 ring-rose-500/30"
              : "border-[var(--border-color)] cursor-grab active:cursor-grabbing"
          }`}
        >
          <div
            className={`absolute inset-0 pointer-events-none ${
              theme === "dark" ? "invert hue-rotate-180 brightness-90" : ""
            }`}
          >
            {mapData.tiles.map((t) => (
              <img
                key={t.key}
                src={t.url}
                alt=""
                draggable={false}
                style={{
                  transform: `translate3d(${t.left}px, ${t.top}px, 0)`,
                  width: "256px",
                  height: "256px",
                }}
                className="absolute top-0 left-0 max-w-none"
              />
            ))}
          </div>

          <svg
            viewBox={`0 0 ${mapViewWidth} ${mapViewHeight}`}
            className="relative z-10 w-full h-full pointer-events-none"
          >
            <defs>
              <linearGradient
                id="routeTelemetryGrad"
                x1="0%"
                y1="0%"
                x2="100%"
                y2="0%"
              >
                <stop offset="0%" stopColor="#0e84eb" />
                <stop offset="40%" stopColor="#6366f1" />
                <stop offset="72%" stopColor="#10b981" />
                <stop offset="100%" stopColor="#f59e0b" />
              </linearGradient>
            </defs>

            {mapData.returnPolylinePath && (
              <path
                d={mapData.returnPolylinePath}
                fill="none"
                stroke="#f59e0b"
                strokeWidth="3"
                strokeDasharray="6 5"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity="0.9"
              />
            )}

            {mapData.polylinePath && (
              <>
                <path
                  d={mapData.polylinePath}
                  fill="none"
                  stroke={
                    theme === "dark"
                      ? "rgba(15, 23, 42, 0.75)"
                      : "rgba(255, 255, 255, 0.85)"
                  }
                  strokeWidth="6.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={mapData.polylinePath}
                  fill="none"
                  stroke={
                    enhancedTheme ? "url(#routeTelemetryGrad)" : "#0e84eb"
                  }
                  strokeWidth="3.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </>
            )}

            {mapData.tollScreens.map((t) => (
              <g key={t.location_id}>
                <circle
                  cx={t.screen.x}
                  cy={t.screen.y}
                  r="6"
                  fill="#ef4444"
                  stroke="#ffffff"
                  strokeWidth="2"
                />
              </g>
            ))}

            {mapData.draftTollScreen && (
              <g>
                <circle
                  cx={mapData.draftTollScreen.x}
                  cy={mapData.draftTollScreen.y}
                  r="7.5"
                  fill="#ef4444"
                  stroke="#ffffff"
                  strokeWidth="2.4"
                />
              </g>
            )}

            {mapData.startScreen && (
              <g>
                <circle
                  cx={mapData.startScreen.x}
                  cy={mapData.startScreen.y}
                  r="6.5"
                  fill="#0e84eb"
                  stroke="#ffffff"
                  strokeWidth="2.2"
                />
              </g>
            )}

            {mapData.endScreen && (
              <g>
                <circle
                  cx={mapData.endScreen.x}
                  cy={mapData.endScreen.y}
                  r="6.5"
                  fill="#f59e0b"
                  stroke="#ffffff"
                  strokeWidth="2.2"
                />
              </g>
            )}
          </svg>

          {isPinningTollOnMap && (
            <div className="absolute inset-x-2.5 top-2.5 z-30 flex items-center justify-between gap-2 px-3 py-1.5 rounded-full bg-rose-600 text-white text-[11px] font-black shadow-md">
              <span className="truncate">
                Tap along the route line to drop toll pin
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsPinningTollOnMap(false);
                  setIsTollModalOpen(true);
                }}
                className="px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-extrabold cursor-pointer shrink-0"
              >
                Cancel
              </button>
            </div>
          )}

          {!isPinningTollOnMap && mapData.hasRoute && (
            <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5 flex-wrap pointer-events-none">
              <div className="px-2.5 py-1 rounded-full text-[11px] font-black tabular-nums backdrop-blur-md bg-white/85 dark:bg-slate-900/85 text-slate-900 dark:text-white border border-black/10 dark:border-white/15 shadow-sm">
                {totalDistance.toFixed(1)} km road distance
                {totalDurationLabel ? ` • ${totalDurationLabel}` : ""}
              </div>
              {roundTrip && (
                <div className="px-2 py-1 rounded-full text-[10px] font-extrabold backdrop-blur-md bg-amber-500/20 dark:bg-amber-500/25 text-amber-900 dark:text-amber-200 border border-amber-500/40 shadow-sm">
                  Outbound + Return
                </div>
              )}
            </div>
          )}

          {!isPinningTollOnMap && (mapPan.x !== 0 || mapPan.y !== 0) && (
            <button
              type="button"
              onClick={() => setMapPan({ x: 0, y: 0 })}
              className="absolute top-2.5 right-2.5 z-20 px-2.5 py-1 rounded-full text-[10px] font-extrabold backdrop-blur-md bg-white/85 dark:bg-slate-900/85 text-slate-900 dark:text-white border border-black/10 dark:border-white/15 cursor-pointer"
            >
              Center Route
            </button>
          )}
        </div>

        <div className="flex justify-between text-[11px] font-extrabold text-[var(--text-muted)]">
          <span>START: {origin.trim() ? origin.split(",")[0] : "—"}</span>
          <span>
            END: {destination.trim() ? destination.split(",")[0] : "—"}
          </span>
        </div>
      </div>

      {/* 2. TILES (Summary Metrics + Route Tolls) */}
      <div className="grid grid-cols-3 gap-3">
        <div
          style={
            enhancedTheme
              ? { borderLeftWidth: "3px", borderLeftColor: "#0e84eb" }
              : undefined
          }
          className="funky-card p-4 text-center space-y-1"
        >
          <div
            className={`text-[11px] font-bold ${
              enhancedTheme
                ? "text-[#025cbc] dark:text-[#60a5fa]"
                : "text-[var(--text-muted)]"
            }`}
          >
            Distance
          </div>
          <div className="text-xl font-black tabular-nums">
            {totalDistance.toFixed(1)} km
          </div>
        </div>
        <div
          style={
            enhancedTheme
              ? { borderLeftWidth: "3px", borderLeftColor: "#10b981" }
              : undefined
          }
          className="funky-card p-4 text-center space-y-1"
        >
          <div
            className={`text-[11px] font-bold ${
              enhancedTheme
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-[var(--text-muted)]"
            }`}
          >
            Fuel
          </div>
          <div className="text-xl font-black tabular-nums">
            {fuelNeeded.toFixed(1)} L
          </div>
        </div>
        <div
          style={
            enhancedTheme
              ? { borderLeftWidth: "3px", borderLeftColor: "#6366f1" }
              : undefined
          }
          className="funky-card p-4 text-center space-y-1"
        >
          <div
            className={`text-[11px] font-bold ${
              enhancedTheme
                ? "text-indigo-600 dark:text-indigo-400"
                : "text-[var(--text-muted)]"
            }`}
          >
            Est. Cost
          </div>
          <div className="text-xl font-black tabular-nums">
            ₹{Math.round(estimatedCost).toLocaleString()}
          </div>
          {isFourWheeler && totalTollCost > 0 && (
            <div className="text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
              ₹{Math.round(fuelCost).toLocaleString()} fuel + ₹
              {Math.round(totalTollCost).toLocaleString()} toll
            </div>
          )}
        </div>
      </div>

      {isFourWheeler && totalDistance > 0 && (
        <div className="funky-card p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <Coins className="w-4 h-4 text-rose-500 shrink-0" />
              <span className="font-black text-sm truncate">
                Tolls on Route ({activeTripTolls.length}/
                {detectedRouteTolls.length})
              </span>
              {totalTollCost > 0 && (
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/35 tabular-nums shrink-0">
                  ₹{Math.round(totalTollCost).toLocaleString()}{" "}
                  {roundTrip ? "(1.5x)" : ""}
                </span>
              )}
            </div>

            {user && (
              <button
                type="button"
                onClick={() => openTollModal()}
                className="funky-btn px-3 py-1.5 rounded-full bg-[var(--accent-secondary)] text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Toll</span>
              </button>
            )}
          </div>

          {activeTripTolls.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">
              {detectedRouteTolls.length > 0
                ? "All detected tolls are skipped for this trip. Re-searching this route will restore them."
                : "No toll plazas matched on this stretch yet. Tap Add Toll to search NHAI plazas or pin a toll on the map."}
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] text-xs">
              {activeTripTolls.map((t) => (
                <div
                  key={t.location_id}
                  className="py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-extrabold truncate flex items-center gap-1.5">
                      <span>{t.plaza_name}</span>
                      <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[var(--accent-secondary)] text-[var(--text-muted)]">
                        {t.location_id}
                      </span>
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      {t.highway ? `${t.highway} • ` : ""}₹{t.one_way_fare}{" "}
                      one-way •{" "}
                      {t.source === "community"
                        ? `${t.report_count} driver ${
                            t.report_count === 1 ? "report" : "reports"
                          }`
                        : "NHAI Rajmargyatra"}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="font-black tabular-nums mr-1">
                      ₹{Math.round(t.tripFare).toLocaleString()}
                    </div>
                    {user && (
                      <button
                        type="button"
                        onClick={() => openTollModal(t)}
                        title="Update shared toll fare"
                        className="p-1.5 rounded-full bg-[var(--accent-secondary)] text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleAvoidTollForTrip(t.location_id)}
                      title="Skip this toll for this trip only"
                      aria-label={`Skip ${t.plaza_name} for this trip`}
                      className="p-1.5 rounded-full bg-red-500/12 text-red-500 hover:bg-red-500/20 transition cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {avoidedTripTolls.length > 0 && (
            <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-1.5 text-[10px]">
              <span className="font-bold text-[var(--text-muted)]">
                Skipped for this trip:
              </span>
              {avoidedTripTolls.map((t) => (
                <button
                  key={t.location_id}
                  type="button"
                  onClick={() => handleRestoreTollForTrip(t.location_id)}
                  className="px-2 py-0.5 rounded-full bg-[var(--accent-secondary)] border border-[var(--border-color)] font-extrabold text-[var(--text-main)] hover:brightness-105 cursor-pointer inline-flex items-center gap-1"
                >
                  <span>{t.plaza_name}</span>
                  <RotateCcw className="w-2.5 h-2.5" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. CALCULATOR FORM */}
      <form onSubmit={calculateRoute} className="funky-card p-6 space-y-4">
        {recentRoutes.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
              <History className="w-3 h-3" />
              <span>Frequent Routes</span>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
              {recentRoutes.map((route) => {
                const oShort = route.origin.split(",")[0];
                const dShort = route.destination.split(",")[0];
                return (
                  <button
                    key={route.id}
                    type="button"
                    onClick={() => handleApplySavedRoute(route)}
                    className="funky-btn shrink-0 px-3 py-1.5 rounded-full bg-[var(--accent-secondary)] text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span className="truncate max-w-[110px]">{oShort}</span>
                    <span className="text-[var(--text-muted)]">→</span>
                    <span className="truncate max-w-[110px]">{dShort}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div ref={originWrapRef} className="relative">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold">Start Location</label>
              <button
                type="button"
                disabled={locatingGps}
                onClick={handleUseCurrentLocation}
                className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#025cbc] dark:text-[#3898ec] hover:opacity-80 cursor-pointer disabled:opacity-50"
              >
                {locatingGps ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <LocateFixed className="w-3 h-3" />
                )}
                <span>Use GPS</span>
              </button>
            </div>

            <div className="relative">
              <input
                value={origin}
                onFocus={() => {
                  if (originSuggestions.length > 0) setShowOriginDropdown(true);
                }}
                onChange={(e) => {
                  setOrigin(e.target.value);
                  setOriginCoords(null);
                }}
                placeholder="Search start city or place"
                autoComplete="off"
                className={inputClass}
              />
              {loadingOriginSug ? (
                <Loader2 className="w-4 h-4 animate-spin text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 mt-0.5" />
              ) : origin ? (
                <button
                  type="button"
                  onClick={() => {
                    setOrigin("");
                    setOriginCoords(null);
                    setOriginSuggestions([]);
                  }}
                  aria-label="Clear start location"
                  className="text-[var(--text-muted)] hover:text-[var(--text-main)] absolute right-3 top-1/2 -translate-y-1/2 mt-0.5 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : null}
            </div>

            {showOriginDropdown && originSuggestions.length > 0 && (
              <div className="glass-popover absolute left-0 right-0 z-50 mt-1.5 overflow-hidden divide-y divide-[var(--border-subtle)] max-h-56 overflow-y-auto">
                {originSuggestions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      setOrigin(item.fullLabel);
                      setOriginCoords({ lat: item.lat, lon: item.lon });
                      setShowOriginDropdown(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-white/20 dark:hover:bg-white/10 transition flex items-start gap-2.5 cursor-pointer"
                  >
                    <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-[#025cbc] dark:text-[#3898ec]" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-extrabold truncate">
                        {item.title}
                      </div>
                      {item.subtitle && (
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div ref={destWrapRef} className="relative">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-bold">Destination</label>
              <button
                type="button"
                onClick={handleSwapLocations}
                title="Swap Start & Destination"
                aria-label="Swap Start and Destination"
                className="inline-flex items-center justify-center p-0.5 text-[#025cbc] dark:text-[#3898ec] hover:opacity-80 transition cursor-pointer"
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="relative">
              <input
                value={destination}
                onFocus={() => {
                  if (destSuggestions.length > 0) setShowDestDropdown(true);
                }}
                onChange={(e) => {
                  setDestination(e.target.value);
                  setDestCoords(null);
                }}
                placeholder="Search destination city or place"
                autoComplete="off"
                className={inputClass}
              />
              {loadingDestSug ? (
                <Loader2 className="w-4 h-4 animate-spin text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 mt-0.5" />
              ) : destination ? (
                <button
                  type="button"
                  onClick={() => {
                    setDestination("");
                    setDestCoords(null);
                    setDestSuggestions([]);
                  }}
                  aria-label="Clear destination"
                  className="text-[var(--text-muted)] hover:text-[var(--text-main)] absolute right-3 top-1/2 -translate-y-1/2 mt-0.5 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : null}
            </div>

            {showDestDropdown && destSuggestions.length > 0 && (
              <div className="glass-popover absolute left-0 right-0 z-50 mt-1.5 overflow-hidden divide-y divide-[var(--border-subtle)] max-h-56 overflow-y-auto">
                {destSuggestions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      setDestination(item.fullLabel);
                      setDestCoords({ lat: item.lat, lon: item.lon });
                      setShowDestDropdown(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-white/20 dark:hover:bg-white/10 transition flex items-start gap-2.5 cursor-pointer"
                  >
                    <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-[#025cbc] dark:text-[#3898ec]" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-extrabold truncate">
                        {item.title}
                      </div>
                      {item.subtitle && (
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
          <div>
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold">Fuel Rate (₹/Liter)</label>

              {lastLoggedFuelRate !== null &&
                (!isEditingFuelPrice ? (
                  <button
                    type="button"
                    onClick={handleEnableManualFuelEdit}
                    className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#025cbc] dark:text-[#3898ec] hover:opacity-80 cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Edit Rate</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleResetToLastFuelRate}
                    className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Use Last (₹{lastLoggedFuelRate.toFixed(2)})</span>
                  </button>
                ))}
            </div>

            <div className="relative">
              <input
                ref={fuelInputRef}
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                readOnly={!canEditFuel}
                value={fuelPrice}
                onWheel={(e) => e.currentTarget.blur()}
                onChange={(e) => setFuelPrice(e.target.value.replace(/-/g, ""))}
                placeholder="Fuel rate in INR"
                className={`w-full mt-1.5 px-3.5 py-2.5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] text-[16px] sm:text-sm font-medium focus:outline-none ${
                  !canEditFuel
                    ? "pr-24 opacity-90 cursor-default"
                    : "focus:ring-2 focus:ring-[#0e84eb]/40"
                }`}
              />

              {!canEditFuel && latestFuelLog && (
                <span className="absolute right-3 top-1/2 -translate-y-1/2 mt-0.5 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-[var(--accent-secondary)] border border-[var(--border-color)] text-[var(--text-muted)] pointer-events-none">
                  Last fill
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={roundTrip}
            onClick={() => setRoundTrip((prev) => !prev)}
            className="funky-btn w-full flex items-center justify-between px-4 py-2.5 rounded-2xl bg-[var(--accent-secondary)] cursor-pointer text-xs font-extrabold"
          >
            <span>Round Trip (2x)</span>
            <span
              className={`relative inline-flex h-6 w-12 shrink-0 items-center rounded-full border transition-colors duration-200 ${
                roundTrip
                  ? "bg-[#1a4b68] dark:bg-[#3b82b6] border-white/50"
                  : "bg-slate-400/35 dark:bg-slate-700/75 border-slate-500/30 dark:border-white/25"
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition-transform duration-200 ${
                  roundTrip ? "translate-x-7" : "translate-x-1"
                }`}
              />
            </span>
          </button>
        </div>

        {errorMsg && (
          <p className="text-xs font-bold text-red-500">{errorMsg}</p>
        )}

        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            disabled={loading}
            className="funky-btn-primary flex-1 py-3 px-5 rounded-full font-black text-xs flex items-center justify-center gap-2 cursor-pointer"
          >
            <Navigation className="w-4 h-4" />
            {loading ? "Calculating Route..." : "Calculate Trip"}
          </button>

          <a
            href={mapsUrl}
            target="_blank"
            rel="noreferrer"
            className="funky-btn py-3 px-5 rounded-full bg-[var(--accent-secondary)] font-black text-xs flex items-center justify-center gap-1.5"
          >
            Google Maps <ExternalLink className="w-3.5 h-3.5" />
          </a>

          {(oneWayKm > 0 || origin.trim() || destination.trim()) && (
            <button
              type="button"
              onClick={handleClearRoute}
              className="funky-btn py-3 px-4 rounded-full bg-[var(--accent-secondary)] font-black text-xs flex items-center justify-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </form>

      {/* 4. CHECKLIST (At the Bottom) */}
      <div className="funky-card p-4 sm:p-5 space-y-3">
        <button
          type="button"
          onClick={() => setChecklistOpen((prev) => !prev)}
          aria-expanded={checklistOpen}
          className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2 min-w-0">
            <ClipboardCheck className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span className="font-black text-sm truncate">
              Pre-Trip Readiness
              {activeVehicle ? ` • ${activeVehicle.name}` : ""}
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black border tabular-nums shrink-0 ${
                completedChecklistCount === totalChecklistCount
                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40"
                  : "bg-[var(--accent-secondary)] text-[var(--text-muted)] border-[var(--border-color)]"
              }`}
            >
              {completedChecklistCount}/{totalChecklistCount} Ready
            </span>
          </div>

          <div className="w-7 h-7 rounded-full bg-[var(--accent-secondary)] border border-[var(--border-color)] flex items-center justify-center shrink-0">
            <ChevronDown
              className={`w-4 h-4 transition-transform duration-200 ${
                checklistOpen ? "rotate-180" : ""
              }`}
            />
          </div>
        </button>

        {checklistOpen && (
          <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
            <div
              className={`px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-2 text-xs ${
                docReadiness.status === "ok"
                  ? "bg-emerald-500/10 border-emerald-500/35"
                  : "bg-amber-500/12 border-amber-500/45"
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {docReadiness.status === "ok" ? (
                  <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" />
                )}
                <div className="min-w-0">
                  <div className="font-extrabold">Documents &amp; PUC</div>
                  <div className="text-[10px] text-[var(--text-muted)] truncate">
                    {docReadiness.summary}
                  </div>
                </div>
              </div>
              <Link
                href="/garage"
                className="text-[10px] font-extrabold text-[#025cbc] dark:text-[#3898ec] shrink-0"
              >
                {docReadiness.status === "ok" ? "Verified" : "Update →"}
              </Link>
            </div>

            <div className="space-y-1.5">
              {checklistItems.map((item) => (
                <div
                  key={item.id}
                  onClick={() => handleToggleChecklistItem(item.id)}
                  className={`px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-2.5 cursor-pointer transition-all ${
                    item.checked
                      ? "bg-emerald-500/10 border-emerald-500/35 opacity-80"
                      : "bg-[var(--accent-secondary)]/75 border-[var(--border-color)] hover:brightness-105"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <span
                      className={`w-5 h-5 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                        item.checked
                          ? "bg-emerald-600 border-emerald-500 text-white"
                          : "bg-[var(--bg-input)] border-[var(--border-color)]"
                      }`}
                    >
                      {item.checked && <Check className="w-3.5 h-3.5" />}
                    </span>
                    <span
                      className={`text-xs font-extrabold truncate ${
                        item.checked
                          ? "line-through text-[var(--text-muted)]"
                          : ""
                      }`}
                    >
                      {item.label}
                    </span>
                  </div>

                  {item.custom && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveChecklistItem(item.id);
                      }}
                      aria-label={`Remove ${item.label}`}
                      className="p-1 rounded-full text-[var(--text-muted)] hover:text-red-500 cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <form
                onSubmit={handleAddChecklistItem}
                className="flex-1 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={newCheckLabel}
                  onChange={(e) => setNewCheckLabel(e.target.value)}
                  placeholder="Add custom check (e.g., Sunglasses, snacks)"
                  className="flex-1 h-9 px-3 rounded-full border border-[var(--border-color)] bg-[var(--bg-input)] text-xs font-medium focus:outline-none"
                />
                <button
                  type="submit"
                  className="funky-btn h-9 px-3 rounded-full bg-[var(--accent-secondary)] text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </form>

              {checklistItems.some((i) => i.checked) && (
                <button
                  type="button"
                  onClick={handleResetChecklist}
                  title="Reset checklist for next trip"
                  className="funky-btn h-9 px-3 rounded-full bg-[var(--accent-secondary)] text-[11px] font-extrabold text-[var(--text-muted)] hover:text-[var(--text-main)] inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Add / Update Toll Plaza Modal (4-Wheeler Only) */}
      {isTollModalOpen && isFourWheeler && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm">
          <div className="glass-modal w-full max-w-sm p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-black leading-tight">
                  Add / Update Toll Plaza
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Anchored by GPS ID so typos never duplicate
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsTollModalOpen(false)}
                className="funky-btn p-2 rounded-full bg-[var(--accent-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTollPlaza} className="space-y-3.5">
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-[var(--accent-secondary)] border border-[var(--border-color)] text-[11px]">
                <div className="min-w-0">
                  <div className="font-extrabold">
                    {tollCoords
                      ? `ID: ${buildLocationId(tollCoords.lat, tollCoords.lon)}`
                      : "Location not pinned yet"}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] truncate">
                    {tollCoords
                      ? `${tollCoords.lat.toFixed(4)}, ${tollCoords.lon.toFixed(4)}`
                      : "Search NHAI plaza or pin on route"}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={startPinningTollOnMap}
                  className="funky-btn px-2.5 py-1.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/35 text-[10px] font-black inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Crosshair className="w-3 h-3" />
                  <span>Pin on Map</span>
                </button>
              </div>

              <div ref={tollWrapRef} className="relative">
                <label className="block text-xs font-bold">
                  Toll Plaza Name (NHAI / Highway)
                </label>
                <input
                  type="text"
                  value={tollPlazaName}
                  onFocus={() => {
                    if (tollSuggestions.length > 0) setShowTollDropdown(true);
                  }}
                  onChange={(e) => setTollPlazaName(e.target.value)}
                  placeholder="Search NHAI plaza or type name"
                  autoComplete="off"
                  className={inputClass}
                />

                {showTollDropdown && tollSuggestions.length > 0 && (
                  <div className="glass-popover absolute left-0 right-0 z-50 mt-1.5 overflow-hidden divide-y divide-[var(--border-subtle)] max-h-48 overflow-y-auto">
                    {tollSuggestions.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          setTollPlazaName(item.title);
                          setTollHighway(item.highway || "");
                          setTollCoords({ lat: item.lat, lon: item.lon });
                          if (item.suggestedFare && !tollOneWayFare) {
                            setTollOneWayFare(String(item.suggestedFare));
                          }
                          setShowTollDropdown(false);
                        }}
                        className="w-full px-3.5 py-2 text-left hover:bg-white/20 dark:hover:bg-white/10 transition flex items-start gap-2 cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-500" />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-extrabold truncate">
                            {item.title}
                          </div>
                          {item.subtitle && (
                            <div className="text-[10px] text-[var(--text-muted)] truncate">
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold">
                  One-Way Car Toll Fare (₹)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min="1"
                  step="1"
                  required
                  value={tollOneWayFare}
                  onWheel={(e) => e.currentTarget.blur()}
                  onChange={(e) =>
                    setTollOneWayFare(e.target.value.replace(/-/g, ""))
                  }
                  placeholder="e.g., 115"
                  className={inputClass}
                />
              </div>

              {tollStatusMsg && (
                <p className="text-xs font-bold text-red-500">
                  {tollStatusMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={savingToll}
                className="funky-btn-primary w-full py-3 rounded-full font-black text-sm cursor-pointer disabled:opacity-50"
              >
                {savingToll ? "Saving Toll..." : "Save Toll Plaza"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
