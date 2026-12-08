"use client";

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { User } from "@supabase/supabase-js";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import {
  VehicleAvatarKey,
  AVATAR_PRESETS,
  getSavedVehicleAvatar,
  saveVehicleAvatar,
} from "@/components/VehicleAvatar";
import { CheckCircle2 } from "lucide-react";

export type PowertrainType =
  | "Petrol"
  | "Diesel"
  | "CNG"
  | "Hybrid"
  | "Electric";
export type WheelerType = "2-Wheeler" | "3-Wheeler" | "4-Wheeler";

export interface Vehicle {
  id: string;
  name: string;
  plate: string;
  manufacturer: string;
  year: number;
  fuel_type: PowertrainType;
  wheeler_type: WheelerType;
  avatar?: VehicleAvatarKey;
  tank_capacity?: number;
  initial_odo: number;
  service_interval_km: number;
  service_interval_days: number;
  last_service_odo: number;
  last_service_date: string;
  last_wash_date: string;
  oil_interval_months?: number;
  oil_interval_km?: number;
  last_oil_date?: string;
  last_oil_odo?: number;
  insurance_expiry?: string;
  puc_expiry?: string;
  rc_expiry?: string;
}

export interface LogEntry {
  id: string;
  vehicle_id: string;
  type: "fuel" | "expense" | "service" | "wash";
  date: string;
  created_at?: string | null;
  amount: number;
  fuel_liters?: number | null;
  odo_reading?: number | null;
  is_full_tank?: boolean;
  category: string;
  notes: string;
  calculated_mileage?: number | null;
}

export interface OwnerProfile {
  syncId: string;
  fullName: string;
  email: string;
  phone: string;
  city: string;
}

const EMPTY_OWNER: OwnerProfile = {
  syncId: "",
  fullName: "",
  email: "",
  phone: "",
  city: "",
};

const DRAFT_ENTRY_KEYS = [
  "atlas_add_entry_draft_v1",
  "atlas_entry_draft",
  "atlas_pending_entry",
];

function purgeStaleEntryDrafts() {
  try {
    DRAFT_ENTRY_KEYS.forEach((k) => {
      window.localStorage.removeItem(k);
      window.sessionStorage.removeItem(k);
    });
  } catch {
    // Ignore storage errors
  }
}

function getLogSortTimestamp(entry: LogEntry): number {
  if (entry.created_at) {
    const parsed = Date.parse(entry.created_at);
    if (!Number.isNaN(parsed)) return parsed;
  }
  const datePart = String(entry.date || "").trim();
  if (datePart) {
    const dayEnd = Date.parse(`${datePart}T23:59:59`);
    if (!Number.isNaN(dayEnd)) return dayEnd;
  }
  return 0;
}

function normalizeAvatarKey(
  rawAvatar: unknown,
  vehicleId?: string,
): VehicleAvatarKey {
  if (
    typeof rawAvatar === "string" &&
    AVATAR_PRESETS.some((preset) => preset.key === rawAvatar)
  ) {
    return rawAvatar as VehicleAvatarKey;
  }
  return getSavedVehicleAvatar(vehicleId);
}

function cleanVehicleManufacturer(
  rawMakeModel: string,
  nickname: string,
): string {
  const tokens = rawMakeModel.trim().split(/\s+/).filter(Boolean);
  const deduped: string[] = [];
  for (const tok of tokens) {
    if (
      deduped.length === 0 ||
      deduped[deduped.length - 1].toLowerCase() !== tok.toLowerCase()
    ) {
      deduped.push(tok);
    }
  }
  if (
    nickname &&
    deduped.length > 1 &&
    deduped[deduped.length - 1].toLowerCase() === nickname.trim().toLowerCase()
  ) {
    deduped.pop();
  }
  return deduped.join(" ");
}

function syncVehicleWashDates(
  vehiclesList: Vehicle[],
  allLogs: LogEntry[],
): Vehicle[] {
  const latestWashByVehicle: Record<string, string> = {};
  for (const log of allLogs) {
    if (log.type !== "wash" || !log.vehicle_id || !log.date) continue;
    const current = latestWashByVehicle[log.vehicle_id];
    if (!current || String(log.date).localeCompare(current) > 0) {
      latestWashByVehicle[log.vehicle_id] = String(log.date);
    }
  }

  return vehiclesList.map((v) => {
    const fromLog = latestWashByVehicle[v.id];
    return {
      ...v,
      last_wash_date: fromLog || v.last_wash_date || "",
    };
  });
}

function recalculateAllFuelMileages(
  allLogs: LogEntry[],
  vehicles: Vehicle[],
): LogEntry[] {
  const initialOdoByVehicle: Record<string, number> = {};
  vehicles.forEach((v) => {
    initialOdoByVehicle[v.id] = Number(v.initial_odo || 0);
  });

  const fuelLogs = allLogs
    .filter((l) => l.type === "fuel")
    .sort((a, b) => {
      const odoA = Number(a.odo_reading || 0);
      const odoB = Number(b.odo_reading || 0);
      if (odoA !== odoB) return odoA - odoB;
      const dateCmp = String(a.date || "").localeCompare(String(b.date || ""));
      if (dateCmp !== 0) return dateCmp;
      return getLogSortTimestamp(a) - getLogSortTimestamp(b);
    });

  const mileageById: Record<string, number | null> = {};

  for (let i = 0; i < fuelLogs.length; i++) {
    const entry = fuelLogs[i];
    const vId = String(entry.vehicle_id || "");
    const odo = Number(entry.odo_reading ?? 0);
    const liters = Number(entry.fuel_liters ?? 0);
    const isFull = entry.is_full_tank !== false;

    if (!isFull || odo <= 0 || liters <= 0) {
      mileageById[entry.id] = null;
      continue;
    }

    let prevFullOdo = 0;
    let partialLitersSum = 0;

    for (let j = i - 1; j >= 0; j--) {
      const prev = fuelLogs[j];
      if (String(prev.vehicle_id || "") !== vId) continue;
      const prevOdo = Number(prev.odo_reading ?? 0);
      const prevLiters = Number(prev.fuel_liters ?? 0);
      const prevIsFull = prev.is_full_tank !== false;

      if (prevOdo <= 0 || prevOdo >= odo) continue;

      if (prevIsFull) {
        prevFullOdo = prevOdo;
        break;
      } else if (prevLiters > 0) {
        partialLitersSum += prevLiters;
      }
    }

    if (
      prevFullOdo === 0 &&
      initialOdoByVehicle[vId] > 0 &&
      initialOdoByVehicle[vId] < odo
    ) {
      prevFullOdo = initialOdoByVehicle[vId];
    }

    const totalLiters = partialLitersSum + liters;
    if (prevFullOdo > 0 && odo > prevFullOdo && totalLiters > 0) {
      mileageById[entry.id] = Number(
        ((odo - prevFullOdo) / totalLiters).toFixed(2),
      );
    } else {
      mileageById[entry.id] = null;
    }
  }

  return allLogs
    .map((l) =>
      l.type === "fuel"
        ? {
            ...l,
            odo_reading:
              Number(l.odo_reading ?? 0) > 0 ? Number(l.odo_reading) : null,
            fuel_liters:
              Number(l.fuel_liters ?? 0) > 0 ? Number(l.fuel_liters) : null,
            is_full_tank: l.is_full_tank !== false,
            calculated_mileage: mileageById[l.id] ?? null,
          }
        : l,
    )
    .sort((a, b) => {
      const tsDiff = getLogSortTimestamp(b) - getLogSortTimestamp(a);
      if (tsDiff !== 0) return tsDiff;
      const dateCmp = String(b.date || "").localeCompare(String(a.date || ""));
      if (dateCmp !== 0) return dateCmp;
      return Number(b.odo_reading || 0) - Number(a.odo_reading || 0);
    });
}

function extractNonFuelItemLabel(e: any, fallbackCategory: string): string {
  const validParts: string[] = [];
  const seen = new Set<string>();

  const vendor = [
    e.workshop,
    e.vendor,
    e.insurer,
    e.provider,
    e.store,
    e.platform,
    e.station,
  ]
    .find((v) => typeof v === "string" && v.trim().length > 0)
    ?.trim();

  if (vendor) {
    seen.add(vendor.toLowerCase());
    validParts.push(vendor);
  }

  const candidates = [
    e.name,
    e.itemName,
    e.item_name,
    e.item,
    e.product,
    e.productName,
    e.policyNumber,
    e.title,
    e.label,
    e.notes,
    e.note,
    e.description,
    e.remarks,
    e.detail,
  ];

  for (const rawVal of candidates) {
    if (!rawVal || typeof rawVal !== "string") continue;
    const trimmed = rawVal.trim();
    const lower = trimmed.toLowerCase();
    if (!trimmed || lower === "full tank" || lower === "fuel fill") continue;
    if (!seen.has(lower)) {
      seen.add(lower);
      validParts.push(trimmed);
    }
  }

  return validParts.length > 0 ? validParts.join(" • ") : fallbackCategory;
}

function parseMotorlyGarageData(raw: any, fallbackEmail?: string) {
  const today = new Date().toISOString().split("T")[0];

  const rawVehicles =
    Array.isArray(raw?.vehicles) && raw.vehicles.length > 0
      ? raw.vehicles
      : raw?.car && Object.keys(raw.car).length > 0
        ? [raw.car]
        : [];

  const mappedVehicles: Vehicle[] = rawVehicles.map((v: any, idx: number) => {
    const rawFuel = String(v.fuelType || v.fuel_type || "Petrol").toLowerCase();
    let fuel_type: PowertrainType = "Petrol";
    if (rawFuel.includes("diesel")) fuel_type = "Diesel";
    else if (rawFuel.includes("cng")) fuel_type = "CNG";
    else if (rawFuel.includes("hybrid")) fuel_type = "Hybrid";
    else if (rawFuel.includes("ev") || rawFuel.includes("electric"))
      fuel_type = "Electric";

    const rawType = String(v.wheeler_type || v.type || "car").toLowerCase();
    let wheeler_type: WheelerType = "4-Wheeler";
    if (
      rawType.includes("2") ||
      rawType.includes("bike") ||
      rawType.includes("scooter")
    ) {
      wheeler_type = "2-Wheeler";
    } else if (rawType.includes("3") || rawType.includes("auto")) {
      wheeler_type = "3-Wheeler";
    }

    const fullMakeModel = [v.make, v.model].filter(Boolean).join(" ").trim();
    const displayName =
      v.nickname || v.name || v.model || fullMakeModel || `Vehicle ${idx + 1}`;
    const cleanedManufacturer = cleanVehicleManufacturer(
      v.manufacturer || fullMakeModel || "",
      displayName,
    );
    const vehicleId = v.id || `motorly-v-${idx}`;
    const resolvedAvatar = normalizeAvatarKey(v.avatar, vehicleId);
    saveVehicleAvatar(vehicleId, resolvedAvatar);

    const lastServiceOdo = Number(v.last_service_odo ?? v.initial_odo ?? 0);
    const lastServiceDate = v.last_service_date || today;

    return {
      id: vehicleId,
      name: displayName,
      plate: String(v.registration || v.plate || "").toUpperCase(),
      manufacturer: cleanedManufacturer,
      year: Number(v.year) || new Date().getFullYear(),
      fuel_type,
      wheeler_type,
      avatar: resolvedAvatar,
      tank_capacity: Number(v.tank ?? v.tank_capacity ?? 0) || undefined,
      initial_odo: Number(v.initial_odo ?? v.odometer ?? 0),
      service_interval_km: Number(
        v.serviceInterval ?? v.service_interval_km ?? 10000,
      ),
      service_interval_days: Number(v.service_interval_days ?? 365),
      last_service_odo: lastServiceOdo,
      last_service_date: lastServiceDate,
      last_wash_date: v.last_wash_date || "",
      oil_interval_months: Number(v.oil_interval_months ?? 6),
      oil_interval_km: Number(v.oil_interval_km ?? 5000),
      last_oil_date: v.last_oil_date || lastServiceDate,
      last_oil_odo: Number(v.last_oil_odo ?? lastServiceOdo),
      insurance_expiry: v.insurance_expiry || "",
      puc_expiry: v.puc_expiry || "",
      rc_expiry: v.rc_expiry || "",
    };
  });

  const defaultVehicleId =
    raw?.activeVehicleId &&
    mappedVehicles.some((v) => v.id === raw.activeVehicleId)
      ? raw.activeVehicleId
      : mappedVehicles[0]?.id || "";

  const rawFuelArray = Array.isArray(raw?.fuel) ? [...raw.fuel] : [];
  const actualFuelItems: any[] = [];
  const misplacedExpenseItems: any[] = [];

  rawFuelArray.forEach((item: any) => {
    const liters = Number(item.liters ?? item.fuel_liters ?? 0);
    const catLower = String(item.category || "").toLowerCase();
    const isNonFuelCategory =
      catLower.includes("accessor") ||
      catLower.includes("wash") ||
      catLower.includes("insur") ||
      catLower.includes("pucc") ||
      catLower.includes("puc") ||
      catLower.includes("oil") ||
      catLower.includes("toll") ||
      catLower.includes("park") ||
      catLower.includes("repair") ||
      catLower.includes("tyre") ||
      catLower.includes("tire") ||
      catLower.includes("expense");

    if (liters > 0 && !isNonFuelCategory) {
      actualFuelItems.push(item);
    } else {
      misplacedExpenseItems.push(item);
    }
  });

  const mappedFuelLogs: LogEntry[] = actualFuelItems.map(
    (f: any, idx: number) => {
      const vId = f.vehicleId || f.vehicle_id || defaultVehicleId;
      const odo = Number(f.odometer ?? f.odo_reading ?? 0) || null;
      const liters = Number(f.liters ?? f.fuel_liters ?? 0) || null;
      const amount = Number(f.amount ?? f.cost ?? f.total ?? 0);
      const noteParts = [f.station, f.notes || f.note || f.description].filter(
        Boolean,
      );
      const isFullTank =
        typeof f.is_full_tank === "boolean"
          ? f.is_full_tank
          : typeof f.isFullTank === "boolean"
            ? f.isFullTank
            : true;

      return {
        id: f.id || `motorly-f-${idx}`,
        vehicle_id: vId,
        type: "fuel",
        date: f.date || today,
        created_at: f.created_at || f.createdAt || null,
        amount,
        fuel_liters: liters,
        odo_reading: odo,
        is_full_tank: isFullTank,
        category: "Fuel",
        notes: noteParts.join(" • ") || "Fuel Fill",
        calculated_mileage: null,
      };
    },
  );

  const legacyInsuranceItems = Array.isArray(raw?.insurance)
    ? raw.insurance.map((ins: any) => ({
        ...ins,
        category: ins.category || "Insurance",
      }))
    : [];

  const rawExpenseList = [
    ...(Array.isArray(raw?.expenses) ? raw.expenses : []),
    ...legacyInsuranceItems,
    ...misplacedExpenseItems,
  ];

  const mappedExpenseLogs: LogEntry[] = rawExpenseList.map(
    (e: any, idx: number) => {
      const cat = String(e.category || e.type || "Accessories");
      const lower = cat.toLowerCase();
      let type: LogEntry["type"] = "expense";
      if (
        (lower.includes("service") || lower.includes("maint")) &&
        !lower.includes("oil")
      ) {
        type = "service";
      } else if (lower.includes("wash") || lower.includes("clean")) {
        type = "wash";
      }

      const resolvedNotes = extractNonFuelItemLabel(e, cat);
      const resolvedAmount = Number(
        e.amount ?? e.cost ?? e.premium ?? e.price ?? e.total ?? 0,
      );

      return {
        id: e.id || `motorly-e-${idx}`,
        vehicle_id: e.vehicleId || e.vehicle_id || defaultVehicleId,
        type,
        date: e.date || e.startDate || today,
        created_at: e.created_at || e.createdAt || null,
        amount: Number.isFinite(resolvedAmount) ? resolvedAmount : 0,
        odo_reading: Number(e.odometer ?? e.odo_reading ?? 0) || null,
        category: cat,
        notes: resolvedNotes,
      };
    },
  );

  const allLogs = recalculateAllFuelMileages(
    [...mappedFuelLogs, ...mappedExpenseLogs],
    mappedVehicles,
  );
  const syncedVehicles = syncVehicleWashDates(mappedVehicles, allLogs);

  const rawOwner = raw?.owner || {};
  const mappedOwner: OwnerProfile = {
    syncId: rawOwner.syncId || "ATL-MOTORLY",
    fullName: rawOwner.name || rawOwner.fullName || "",
    email: rawOwner.email || fallbackEmail || "",
    phone: rawOwner.phone || "",
    city: rawOwner.city || "",
  };

  return {
    mappedVehicles: syncedVehicles,
    allLogs,
    mappedOwner,
    activeId: defaultVehicleId,
  };
}

interface AppContextType {
  theme: "light" | "dark";
  toggleTheme: () => void;
  user: User | null;
  authLoading: boolean;
  initialDataLoaded: boolean;
  syncStatus: "signed_out" | "syncing" | "synced" | "error";
  lastError: string | null;
  entrySavedToast: string | null;
  signInWithGoogle: () => Promise<void>;
  signInWithPassword: (
    email: string,
    password: string,
  ) => Promise<{ error?: string }>;
  signInWithSyncId: (
    syncId: string,
    pinOrPassword: string,
  ) => Promise<{ error?: string }>;
  signInWithPasskey: () => Promise<{ error?: string }>;
  updateAccountPassword: (newPassword: string) => Promise<{ error?: string }>;
  registerPasskey: () => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  vehicles: Vehicle[];
  activeVehicle: Vehicle | null;
  setActiveVehicleId: (id: string) => void;
  logs: LogEntry[];
  addLog: (
    entry: Omit<LogEntry, "id">,
    vehicleUpdates?: Partial<Vehicle>,
  ) => Promise<void>;
  updateLog: (id: string, updates: Partial<LogEntry>) => Promise<void>;
  deleteLog: (id: string) => Promise<void>;
  addVehicle: (v: Omit<Vehicle, "id">) => Promise<Vehicle>;
  updateVehicle: (id: string, updates: Partial<Vehicle>) => void;
  deleteVehicle: (id: string) => void;
  clearAllData: () => void;
  owner: OwnerProfile;
  updateOwner: (updates: Partial<OwnerProfile>) => void;
  deleteAccount: () => Promise<void>;
  isDemoMode: boolean;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();

  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [initialDataLoaded, setInitialDataLoaded] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<
    "signed_out" | "syncing" | "synced" | "error"
  >("signed_out");
  const [lastError, setLastError] = useState<string | null>(null);
  const [entrySavedToast, setEntrySavedToast] = useState<string | null>(null);
  const [isEntrySavedVisible, setIsEntrySavedVisible] = useState<boolean>(false);
  const toastRafRef = useRef<number | null>(null);
  const toastFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastUnmountTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [rawGarageBlob, setRawGarageBlob] = useState<any>({});

  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [activeVehicleId, setActiveVehicleId] = useState<string>("");
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [owner, setOwner] = useState<OwnerProfile>(EMPTY_OWNER);
  const isDemoMode = !isSupabaseConfigured || !user;

  const clearToastTimers = useCallback(() => {
    if (toastRafRef.current !== null) {
      cancelAnimationFrame(toastRafRef.current);
      toastRafRef.current = null;
    }
    if (toastFadeTimerRef.current) {
      clearTimeout(toastFadeTimerRef.current);
      toastFadeTimerRef.current = null;
    }
    if (toastUnmountTimerRef.current) {
      clearTimeout(toastUnmountTimerRef.current);
      toastUnmountTimerRef.current = null;
    }
  }, []);

  const triggerEntrySavedToast = useCallback(
    (message = "Entry saved") => {
      clearToastTimers();
      setEntrySavedToast(message);
      setIsEntrySavedVisible(false);

      toastRafRef.current = requestAnimationFrame(() => {
        toastRafRef.current = requestAnimationFrame(() => {
          setIsEntrySavedVisible(true);
          toastRafRef.current = null;
        });
      });

      toastFadeTimerRef.current = setTimeout(() => {
        setIsEntrySavedVisible(false);
        toastFadeTimerRef.current = null;
      }, 2150);

      toastUnmountTimerRef.current = setTimeout(() => {
        setEntrySavedToast(null);
        toastUnmountTimerRef.current = null;
      }, 2500);
    },
    [clearToastTimers],
  );

  useEffect(() => {
    return () => {
      clearToastTimers();
    };
  }, [clearToastTimers]);

  useEffect(() => {
    purgeStaleEntryDrafts();
  }, [pathname]);

  useEffect(() => {
    if (!authLoading && !user && pathname !== "/") {
      router.replace("/");
    }
  }, [authLoading, user, pathname, router]);

  const pushToSupabase = useCallback(
    async (
      currentUser: User | null,
      nextVehicles: Vehicle[],
      nextLogs: LogEntry[],
      nextOwner: OwnerProfile,
      existingBlob: any,
    ) => {
      if (!supabase || !currentUser) return;
      setSyncStatus("syncing");
      setLastError(null);

      const motorlyVehicles = nextVehicles.map((v) => {
        const cleanMake = cleanVehicleManufacturer(v.manufacturer, v.name);
        const avatarKey = normalizeAvatarKey(v.avatar, v.id);
        return {
          id: v.id,
          nickname: v.name,
          manufacturer: cleanMake,
          make: cleanMake,
          model: "",
          year: String(v.year),
          registration: v.plate,
          fuelType: v.fuel_type,
          wheeler_type: v.wheeler_type,
          avatar: avatarKey,
          tank: v.tank_capacity ? String(v.tank_capacity) : "",
          type: v.wheeler_type === "2-Wheeler" ? "bike" : "car",
          serviceInterval: String(v.service_interval_km),
          initial_odo: v.initial_odo,
          last_service_odo: v.last_service_odo,
          last_service_date: v.last_service_date,
          last_wash_date: v.last_wash_date,
          oil_interval_months: v.oil_interval_months ?? 6,
          oil_interval_km: v.oil_interval_km ?? 5000,
          last_oil_date: v.last_oil_date || v.last_service_date,
          last_oil_odo: v.last_oil_odo ?? v.last_service_odo,
          insurance_expiry: v.insurance_expiry || "",
          puc_expiry: v.puc_expiry || "",
          rc_expiry: v.rc_expiry || "",
        };
      });

      const fuelLogs = nextLogs
        .filter((l) => l.type === "fuel")
        .map((l) => ({
          id: l.id,
          vehicleId: l.vehicle_id,
          date: l.date,
          created_at: l.created_at ?? null,
          amount: l.amount,
          liters: l.fuel_liters ?? 0,
          odometer: l.odo_reading ?? 0,
          is_full_tank: l.is_full_tank !== false,
          note: l.notes,
          category: "Fuel",
          calculated_mileage: l.calculated_mileage ?? null,
        }));

      const expenseLogs = nextLogs
        .filter((l) => l.type !== "fuel")
        .map((l) => ({
          id: l.id,
          vehicleId: l.vehicle_id,
          date: l.date,
          created_at: l.created_at ?? null,
          amount: l.amount,
          category: l.category,
          odometer: l.odo_reading ?? null,
          name: l.notes,
          title: l.notes,
          note: l.notes,
        }));

      const updatedPayload = {
        ...existingBlob,
        car: motorlyVehicles[0] || {},
        vehicles: motorlyVehicles,
        fuel: fuelLogs,
        expenses: expenseLogs,
        activeVehicleId: nextVehicles[0]?.id || "vehicle-primary",
        owner: {
          ...(existingBlob?.owner || {}),
          name: nextOwner.fullName,
          email: nextOwner.email,
          phone: nextOwner.phone,
          city: nextOwner.city,
          syncId: nextOwner.syncId,
        },
        updatedAt: new Date().toISOString(),
      };

      setRawGarageBlob(updatedPayload);

      const { error } = await supabase.from("user_garages").upsert(
        {
          user_id: currentUser.id,
          garage_data: updatedPayload,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" },
      );

      if (error) {
        setLastError(error.message);
        setSyncStatus("error");
      } else {
        setSyncStatus("synced");
      }
    },
    [],
  );

  const loadFromSupabase = useCallback(async (authUser: User) => {
    if (!supabase) return;
    setSyncStatus("syncing");
    setLastError(null);

    const { data, error } = await supabase
      .from("user_garages")
      .select("garage_data")
      .eq("user_id", authUser.id)
      .maybeSingle();

    if (error) {
      setLastError(error.message);
      setSyncStatus("error");
      setInitialDataLoaded(true);
      return;
    }

    if (data?.garage_data) {
      setRawGarageBlob(data.garage_data);
      const { mappedVehicles, allLogs, mappedOwner, activeId } =
        parseMotorlyGarageData(data.garage_data, authUser.email);

      setVehicles(mappedVehicles);
      setActiveVehicleId(activeId);
      localStorage.setItem("atlas_vehicles", JSON.stringify(mappedVehicles));

      setLogs(allLogs);
      localStorage.setItem("atlas_logs", JSON.stringify(allLogs));

      const mergedOwner: OwnerProfile = {
        ...mappedOwner,
        syncId: "ATL-" + authUser.id.slice(0, 6).toUpperCase(),
        email: mappedOwner.email || authUser.email || "",
        fullName:
          mappedOwner.fullName || authUser.user_metadata?.full_name || "",
      };
      setOwner(mergedOwner);
      localStorage.setItem("atlas_owner", JSON.stringify(mergedOwner));
    } else {
      const newOwner: OwnerProfile = {
        syncId: "ATL-" + authUser.id.slice(0, 6).toUpperCase(),
        fullName: authUser.user_metadata?.full_name || "",
        email: authUser.email || "",
        phone: "",
        city: "",
      };
      setVehicles([]);
      setLogs([]);
      setActiveVehicleId("");
      setOwner(newOwner);
      localStorage.setItem("atlas_vehicles", JSON.stringify([]));
      localStorage.setItem("atlas_logs", JSON.stringify([]));
      localStorage.setItem("atlas_owner", JSON.stringify(newOwner));
    }
    setSyncStatus("synced");
    setInitialDataLoaded(true);
  }, []);

  useEffect(() => {
    purgeStaleEntryDrafts();

    const savedTheme = localStorage.getItem("atlas_theme") as
      | "light"
      | "dark"
      | null;
    if (savedTheme) {
      setTheme(savedTheme);
      document.documentElement.classList.toggle("dark", savedTheme === "dark");
    }

    try {
      const cachedVehicles: Vehicle[] = JSON.parse(
        localStorage.getItem("atlas_vehicles") || "[]",
      );
      const cachedLogs = JSON.parse(localStorage.getItem("atlas_logs") || "[]");
      const cachedOwner = JSON.parse(
        localStorage.getItem("atlas_owner") || "null",
      );
      const normalizedLogs = Array.isArray(cachedLogs)
        ? recalculateAllFuelMileages(cachedLogs, cachedVehicles)
        : [];
      if (Array.isArray(cachedVehicles) && cachedVehicles.length > 0) {
        const hydratedVehicles = syncVehicleWashDates(
          cachedVehicles.map((v) => ({
            ...v,
            avatar: normalizeAvatarKey(v.avatar, v.id),
          })),
          normalizedLogs,
        );
        setVehicles(hydratedVehicles);
        setActiveVehicleId(hydratedVehicles[0].id);
      }
      if (normalizedLogs.length > 0) {
        setLogs(normalizedLogs);
      }
      if (cachedOwner) {
        setOwner(cachedOwner);
      }
    } catch {
      // Ignore malformed cache
    }

    if (!supabase) {
      setAuthLoading(false);
      setInitialDataLoaded(true);
      return;
    }

    supabase.auth.getSession().then(async ({ data: { session } }) => {
      const currentUser = session?.user ?? null;
      setUser(currentUser);
      if (currentUser) {
        await loadFromSupabase(currentUser);
      } else {
        setSyncStatus("signed_out");
        setInitialDataLoaded(true);
      }
      setAuthLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (_event, session) => {
      const currentUser = session?.user ?? null;
      setUser(currentUser);
      if (currentUser) {
        await loadFromSupabase(currentUser);
      } else {
        setVehicles([]);
        setLogs([]);
        setActiveVehicleId("");
        setOwner(EMPTY_OWNER);
        setSyncStatus("signed_out");
        setInitialDataLoaded(true);
      }
      setAuthLoading(false);
    });

    return () => subscription.unsubscribe();
  }, [loadFromSupabase]);

  const signInWithGoogle = async () => {
    if (!supabase) {
      const msg =
        "Supabase keys missing in .env.local. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY and restart npm run dev.";
      setLastError(msg);
      alert(msg);
      return;
    }
    setSyncStatus("syncing");
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/`,
      },
    });
    if (error) {
      setSyncStatus("error");
      setLastError(error.message);
      alert(`Sign-in error: ${error.message}`);
    } else if (data?.url) {
      window.location.href = data.url;
    }
  };

  const signInWithPassword = async (
    emailInput: string,
    passwordInput: string,
  ): Promise<{ error?: string }> => {
    if (!supabase) {
      return { error: "Supabase is not configured." };
    }
    const cleanEmail = emailInput.trim().toLowerCase();
    if (!cleanEmail || !passwordInput) {
      return { error: "Enter both your email and password." };
    }
    setSyncStatus("syncing");
    const { error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password: passwordInput,
    });
    if (error) {
      setSyncStatus("signed_out");
      return { error: error.message };
    }
    return {};
  };

  const signInWithSyncId = async (
    syncIdInput: string,
    pinOrPassword: string,
  ): Promise<{ error?: string }> => {
    if (!supabase) {
      return { error: "Supabase is not configured." };
    }
    const cleanSyncId = syncIdInput.trim().toUpperCase();
    if (!cleanSyncId || !pinOrPassword) {
      return { error: "Enter your Atlas Sync ID and PIN / Password." };
    }
    setSyncStatus("syncing");

    const { data: resolvedEmail, error: rpcError } = await supabase.rpc(
      "resolve_sync_id_email",
      { p_sync_id: cleanSyncId },
    );

    if (rpcError) {
      setSyncStatus("signed_out");
      return {
        error:
          "Sync ID lookup is not enabled in Supabase yet. Run the resolve_sync_id_email SQL function first.",
      };
    }

    if (!resolvedEmail || typeof resolvedEmail !== "string") {
      setSyncStatus("signed_out");
      return { error: `No Atlas account found for Sync ID "${cleanSyncId}".` };
    }

    const { error: signInErr } = await supabase.auth.signInWithPassword({
      email: resolvedEmail,
      password: pinOrPassword,
    });

    if (signInErr) {
      setSyncStatus("signed_out");
      return { error: signInErr.message };
    }
    return {};
  };

  const signInWithPasskey = async (): Promise<{ error?: string }> => {
    if (!supabase) {
      return { error: "Supabase is not configured." };
    }
    const authAny = supabase.auth as any;
    if (typeof authAny.signInWithPasskey !== "function") {
      return {
        error: "Passkey authentication is unavailable in this browser.",
      };
    }
    setSyncStatus("syncing");
    const { error } = await authAny.signInWithPasskey();
    if (error) {
      setSyncStatus("signed_out");
      return { error: error.message };
    }
    return {};
  };

  const updateAccountPassword = async (
    newPassword: string,
  ): Promise<{ error?: string }> => {
    if (!supabase || !user) {
      return { error: "Sign in first to set a password or PIN." };
    }
    if (newPassword.length < 6) {
      return { error: "Password / PIN must be at least 6 characters." };
    }
    const { error } = await supabase.auth.updateUser({
      password: newPassword,
    });
    if (error) {
      return { error: error.message };
    }
    return {};
  };

  const registerPasskey = async (): Promise<{ error?: string }> => {
    if (!supabase || !user) {
      return { error: "Sign in first to register a passkey." };
    }
    const authAny = supabase.auth as any;
    if (typeof authAny.registerPasskey !== "function") {
      return {
        error: "Passkey registration is unavailable in this browser.",
      };
    }
    const { error } = await authAny.registerPasskey({
      friendlyName: `${owner.fullName || "Atlas"} (${navigator.platform || "Device"})`,
    });
    if (error) {
      return { error: error.message };
    }
    return {};
  };

  const signOut = async () => {
    try {
      if (supabase) {
        await supabase.auth.signOut({ scope: "local" });
      }
    } catch (err) {
      console.error("Sign out error:", err);
    } finally {
      purgeStaleEntryDrafts();
      localStorage.removeItem("atlas_vehicles");
      localStorage.removeItem("atlas_logs");
      localStorage.removeItem("atlas_owner");
      Object.keys(localStorage).forEach((key) => {
        if (key.startsWith("sb-")) localStorage.removeItem(key);
      });

      setUser(null);
      setVehicles([]);
      setLogs([]);
      setActiveVehicleId("");
      setOwner(EMPTY_OWNER);
      setRawGarageBlob({});
      setLastError(null);
      setSyncStatus("signed_out");
      router.replace("/");
    }
  };

  const toggleTheme = () => {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    localStorage.setItem("atlas_theme", next);
    document.documentElement.classList.toggle("dark", next === "dark");
  };

  const addLog = async (
    entry: Omit<LogEntry, "id">,
    vehicleUpdates?: Partial<Vehicle>,
  ) => {
    purgeStaleEntryDrafts();
    const nowIso = new Date().toISOString();
    const newLog: LogEntry = {
      ...entry,
      is_full_tank:
        entry.type === "fuel" ? entry.is_full_tank !== false : undefined,
      created_at: entry.created_at || nowIso,
      id: "log-" + Date.now(),
    };

    const isOilEntry =
      (entry.type === "service" || entry.type === "expense") &&
      /oil/i.test(`${entry.category} ${entry.notes || ""}`);

    const updatedLogs = recalculateAllFuelMileages(
      [newLog, ...logs],
      vehicles,
    );

    const updatedVehicles = syncVehicleWashDates(
      vehicles.map((v) => {
        if (v.id !== entry.vehicle_id) return v;
        return {
          ...v,
          ...(entry.type === "wash" ? { last_wash_date: entry.date } : {}),
          ...(entry.type === "service"
            ? {
                last_service_date: entry.date,
                ...(entry.odo_reading
                  ? { last_service_odo: entry.odo_reading }
                  : {}),
              }
            : {}),
          ...(isOilEntry
            ? {
                last_oil_date: entry.date,
                ...(entry.odo_reading
                  ? { last_oil_odo: entry.odo_reading }
                  : {}),
              }
            : {}),
          ...(vehicleUpdates || {}),
        };
      }),
      updatedLogs,
    );

    setVehicles(updatedVehicles);
    setLogs(updatedLogs);
    try {
      localStorage.setItem("atlas_vehicles", JSON.stringify(updatedVehicles));
      localStorage.setItem("atlas_logs", JSON.stringify(updatedLogs));
    } catch {
      // Ignore storage errors
    }
    triggerEntrySavedToast("Entry saved");

    await pushToSupabase(
      user,
      updatedVehicles,
      updatedLogs,
      owner,
      rawGarageBlob,
    );
  };

  const updateLog = async (id: string, updates: Partial<LogEntry>) => {
    const rawUpdated = logs.map((l) =>
      l.id === id ? { ...l, ...updates } : l,
    );
    const updatedLogs = recalculateAllFuelMileages(rawUpdated, vehicles);
    const updatedVehicles = syncVehicleWashDates(vehicles, updatedLogs);
    setVehicles(updatedVehicles);
    setLogs(updatedLogs);
    try {
      localStorage.setItem("atlas_vehicles", JSON.stringify(updatedVehicles));
      localStorage.setItem("atlas_logs", JSON.stringify(updatedLogs));
    } catch {
      // Ignore storage errors
    }
    await pushToSupabase(
      user,
      updatedVehicles,
      updatedLogs,
      owner,
      rawGarageBlob,
    );
  };

  const deleteLog = async (id: string) => {
    const remainingLogs = logs.filter((l) => l.id !== id);
    const updatedLogs = recalculateAllFuelMileages(remainingLogs, vehicles);
    const updatedVehicles = syncVehicleWashDates(vehicles, updatedLogs);
    setVehicles(updatedVehicles);
    setLogs(updatedLogs);
    try {
      localStorage.setItem("atlas_vehicles", JSON.stringify(updatedVehicles));
      localStorage.setItem("atlas_logs", JSON.stringify(updatedLogs));
    } catch {
      // Ignore storage errors
    }
    await pushToSupabase(
      user,
      updatedVehicles,
      updatedLogs,
      owner,
      rawGarageBlob,
    );
  };

  const addVehicle = async (v: Omit<Vehicle, "id">): Promise<Vehicle> => {
    const id = "veh-" + Date.now();
    const resolvedAvatar = normalizeAvatarKey(v.avatar, id);
    saveVehicleAvatar(id, resolvedAvatar);

    const newVehicle: Vehicle = {
      ...v,
      id,
      avatar: resolvedAvatar,
      oil_interval_months: v.oil_interval_months ?? 6,
      oil_interval_km: v.oil_interval_km ?? 5000,
      last_oil_date: v.last_oil_date || v.last_service_date,
      last_oil_odo: v.last_oil_odo ?? v.last_service_odo,
    };
    const updated = [...vehicles, newVehicle];
    setVehicles(updated);
    setActiveVehicleId(newVehicle.id);
    localStorage.setItem("atlas_vehicles", JSON.stringify(updated));
    await pushToSupabase(user, updated, logs, owner, rawGarageBlob);
    return newVehicle;
  };

  const updateVehicle = (id: string, updates: Partial<Vehicle>) => {
    const updated = syncVehicleWashDates(
      vehicles.map((v) => {
        if (v.id !== id) return v;
        const nextAvatar = updates.avatar
          ? normalizeAvatarKey(updates.avatar, id)
          : normalizeAvatarKey(v.avatar, id);
        if (updates.avatar) {
          saveVehicleAvatar(id, nextAvatar);
        }
        return {
          ...v,
          ...updates,
          avatar: nextAvatar,
        };
      }),
      logs,
    );
    const recalculatedLogs = recalculateAllFuelMileages(logs, updated);
    setVehicles(updated);
    setLogs(recalculatedLogs);
    localStorage.setItem("atlas_vehicles", JSON.stringify(updated));
    localStorage.setItem("atlas_logs", JSON.stringify(recalculatedLogs));
    pushToSupabase(user, updated, recalculatedLogs, owner, rawGarageBlob);
  };

  const deleteVehicle = (id: string) => {
    const updatedVehicles = vehicles.filter((v) => v.id !== id);
    const updatedLogs = logs.filter((l) => l.vehicle_id !== id);
    setVehicles(updatedVehicles);
    setLogs(updatedLogs);
    localStorage.setItem("atlas_vehicles", JSON.stringify(updatedVehicles));
    localStorage.setItem("atlas_logs", JSON.stringify(updatedLogs));
    if (activeVehicleId === id) {
      setActiveVehicleId(updatedVehicles[0]?.id || "");
    }
    pushToSupabase(user, updatedVehicles, updatedLogs, owner, rawGarageBlob);
  };

  const clearAllData = () => {
    purgeStaleEntryDrafts();
    setVehicles([]);
    setLogs([]);
    setActiveVehicleId("");
    localStorage.setItem("atlas_vehicles", JSON.stringify([]));
    localStorage.setItem("atlas_logs", JSON.stringify([]));
    pushToSupabase(user, [], [], owner, rawGarageBlob);
  };

  const updateOwner = (updates: Partial<OwnerProfile>) => {
    const next = { ...owner, ...updates };
    setOwner(next);
    localStorage.setItem("atlas_owner", JSON.stringify(next));
    pushToSupabase(user, vehicles, logs, next, rawGarageBlob);
  };

  const deleteAccount = async () => {
    purgeStaleEntryDrafts();
    await pushToSupabase(user, [], [], EMPTY_OWNER, {});
    await signOut();
  };

  const activeVehicle =
    vehicles.find((v) => v.id === activeVehicleId) || vehicles[0] || null;

  return (
    <AppContext.Provider
      value={{
        theme,
        toggleTheme,
        user,
        authLoading,
        initialDataLoaded,
        syncStatus,
        lastError,
        entrySavedToast,
        signInWithGoogle,
        signInWithPassword,
        signInWithSyncId,
        signInWithPasskey,
        updateAccountPassword,
        registerPasskey,
        signOut,
        vehicles,
        activeVehicle,
        setActiveVehicleId,
        logs,
        addLog,
        updateLog,
        deleteLog,
        addVehicle,
        updateVehicle,
        deleteVehicle,
        clearAllData,
        owner,
        updateOwner,
        deleteAccount,
        isDemoMode,
      }}
    >
      {entrySavedToast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            opacity: isEntrySavedVisible ? 1 : 0,
            transform: isEntrySavedVisible
              ? "translate(-50%, 0px) scale(1)"
              : "translate(-50%, -10px) scale(0.97)",
            transition:
              "opacity 320ms cubic-bezier(0.22, 1, 0.36, 1), transform 340ms cubic-bezier(0.22, 1, 0.36, 1)",
          }}
          className="fixed top-20 left-1/2 z-[80] px-4 py-2 rounded-full bg-emerald-600 text-white text-xs font-black shadow-lg flex items-center gap-1.5 pointer-events-none will-change-transform"
        >
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{entrySavedToast}</span>
        </div>
      )}
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}