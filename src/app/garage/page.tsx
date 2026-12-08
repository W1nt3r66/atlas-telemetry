"use client";

import React, { useState, useEffect, useMemo } from "react";
import {
  useApp,
  PowertrainType,
  WheelerType,
  Vehicle,
} from "@/context/AppContext";
import { useDashboardTheme } from "@/hooks/useDashboardTheme";
import VehicleAvatar, {
  AVATAR_PRESETS,
  VehicleAvatarKey,
  getSavedVehicleAvatar,
  saveVehicleAvatar,
} from "@/components/VehicleAvatar";
import {
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  CheckCircle2,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

const INDIAN_PLATE_REGEX =
  /^(?:[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}|[0-9]{2}BH[0-9]{4}[A-Z]{1,2})$/;

function getPresetsForWheeler(wheeler: WheelerType) {
  const targetCategory = wheeler === "2-Wheeler" ? "2-Wheeler" : "4-Wheeler";
  const filtered = AVATAR_PRESETS.filter((p) => p.category === targetCategory);
  return filtered.length > 0 ? filtered : AVATAR_PRESETS;
}

function getDefaultAvatarForWheeler(wheeler: WheelerType): VehicleAvatarKey {
  const pool = getPresetsForWheeler(wheeler);
  if (wheeler === "2-Wheeler") {
    return (pool[0]?.key || "HotCruze") as VehicleAvatarKey;
  }
  return (pool.find((p) => p.key === "PrinceofCalcutta")?.key ||
    pool[0]?.key ||
    "PrinceofCalcutta") as VehicleAvatarKey;
}

function isValidIndianPlate(raw: string): boolean {
  const cleaned = raw.replace(/[\s-]/g, "").toUpperCase();
  return INDIAN_PLATE_REGEX.test(cleaned);
}

export default function GaragePage() {
  const {
    vehicles,
    activeVehicle,
    setActiveVehicleId,
    addVehicle,
    updateVehicle,
    deleteVehicle,
  } = useApp();
  const { enhancedTheme } = useDashboardTheme();

  const [name, setName] = useState("");
  const [plate, setPlate] = useState("");
  const [manufacturer, setManufacturer] = useState("");
  const [year, setYear] = useState("");
  const [serviceInterval, setServiceInterval] = useState("");
  const [fuelType, setFuelType] = useState<PowertrainType>("Petrol");
  const [wheelerType, setWheelerType] = useState<WheelerType>("4-Wheeler");
  const [selectedAvatar, setSelectedAvatar] =
    useState<VehicleAvatarKey>("PrinceofCalcutta");
  const [initialOdo, setInitialOdo] = useState("");
  const [lastServiceOdo, setLastServiceOdo] = useState("");
  const [oilIntervalMonths, setOilIntervalMonths] = useState("6");
  const [oilIntervalKm, setOilIntervalKm] = useState("5000");
  const [insuranceExpiry, setInsuranceExpiry] = useState("");
  const [pucExpiry, setPucExpiry] = useState("");
  const [rcExpiry, setRcExpiry] = useState("");
  const [formError, setFormError] = useState("");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editPlate, setEditPlate] = useState("");
  const [editYear, setEditYear] = useState("");
  const [editWheelerType, setEditWheelerType] =
    useState<WheelerType>("4-Wheeler");
  const [editServiceInterval, setEditServiceInterval] = useState("10000");
  const [editOilIntervalMonths, setEditOilIntervalMonths] = useState("6");
  const [editOilIntervalKm, setEditOilIntervalKm] = useState("5000");
  const [editAvatar, setEditAvatar] =
    useState<VehicleAvatarKey>("PrinceofCalcutta");
  const [editInsuranceExpiry, setEditInsuranceExpiry] = useState("");
  const [editPucExpiry, setEditPucExpiry] = useState("");
  const [editRcExpiry, setEditRcExpiry] = useState("");
  const [editError, setEditError] = useState("");

  const [avatarTick, setAvatarTick] = useState(0);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const addPresets = useMemo(
    () => getPresetsForWheeler(wheelerType),
    [wheelerType],
  );
  const editPresets = useMemo(
    () => getPresetsForWheeler(editWheelerType),
    [editWheelerType],
  );

  useEffect(() => {
    const syncAvatars = () => setAvatarTick((n) => n + 1);
    window.addEventListener("atlas:vehicle-avatar-change", syncAvatars);
    return () =>
      window.removeEventListener("atlas:vehicle-avatar-change", syncAvatars);
  }, []);

  const handleWheelerChange = (nextWheeler: WheelerType) => {
    setWheelerType(nextWheeler);
    const nextPool = getPresetsForWheeler(nextWheeler);
    if (!nextPool.some((p) => p.key === selectedAvatar)) {
      setSelectedAvatar(getDefaultAvatarForWheeler(nextWheeler));
    }
  };

  const handleEditWheelerChange = (nextWheeler: WheelerType) => {
    setEditWheelerType(nextWheeler);
    const nextPool = getPresetsForWheeler(nextWheeler);
    if (!nextPool.some((p) => p.key === editAvatar)) {
      setEditAvatar(getDefaultAvatarForWheeler(nextWheeler));
    }
  };

  const triggerToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3200);
  };

  const resolveVehicleAvatar = (v: Vehicle): VehicleAvatarKey => {
    const vWheeler: WheelerType =
      v.wheeler_type === "2-Wheeler" ? "2-Wheeler" : "4-Wheeler";
    const allowedKeys = new Set(
      getPresetsForWheeler(vWheeler).map((p) => p.key),
    );
    const direct = (v as Vehicle & { avatar?: string | null }).avatar;
    if (direct && allowedKeys.has(direct)) {
      return direct as VehicleAvatarKey;
    }
    const saved = getSavedVehicleAvatar(v.id);
    if (saved && allowedKeys.has(saved)) {
      return saved;
    }
    return getDefaultAvatarForWheeler(vWheeler);
  };

  const handleAddVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");

    const cleanName = name.trim();
    const cleanPlate = plate.replace(/[\s-]/g, "").toUpperCase();
    const cleanMake = manufacturer.trim();

    if (
      !cleanName ||
      !cleanPlate ||
      !cleanMake ||
      !year.trim() ||
      !serviceInterval.trim() ||
      !initialOdo.trim() ||
      !lastServiceOdo.trim()
    ) {
      setFormError("All mandatory fields (*) must be completed.");
      return;
    }

    if (!isValidIndianPlate(cleanPlate)) {
      setFormError(
        "Enter a valid Indian State plate (e.g., WB02AB1234) or BH series plate (e.g., 25BH0980T).",
      );
      return;
    }

    const normalizedWheeler: WheelerType =
      wheelerType === "2-Wheeler" ? "2-Wheeler" : "4-Wheeler";
    const today = new Date().toISOString().split("T")[0];
    const parsedOilMonths = Math.max(1, Number(oilIntervalMonths) || 6);
    const parsedOilKm = Math.max(100, Number(oilIntervalKm) || 5000);
    const parsedLastServiceOdo = Number(lastServiceOdo);

    const created = (await addVehicle({
      name: cleanName,
      plate: cleanPlate,
      manufacturer: cleanMake,
      year: Number(year),
      fuel_type: fuelType,
      wheeler_type: normalizedWheeler,
      initial_odo: Number(initialOdo),
      service_interval_km: Number(serviceInterval),
      service_interval_days: 365,
      last_service_odo: parsedLastServiceOdo,
      last_service_date: today,
      last_wash_date: today,
      oil_interval_months: parsedOilMonths,
      oil_interval_km: parsedOilKm,
      last_oil_date: today,
      last_oil_odo: parsedLastServiceOdo,
      insurance_expiry: insuranceExpiry || "",
      puc_expiry: pucExpiry || "",
      rc_expiry: rcExpiry || "",
    } as Omit<Vehicle, "id">)) as Vehicle | undefined | null;

    if (created?.id) {
      saveVehicleAvatar(created.id, selectedAvatar);
      try {
        await updateVehicle(created.id, {
          avatar: selectedAvatar,
        } as Partial<Vehicle>);
      } catch {
        // Local avatar map remains active if DB column isn't present
      }
    }

    setName("");
    setPlate("");
    setManufacturer("");
    setYear("");
    setServiceInterval("");
    setWheelerType("4-Wheeler");
    setSelectedAvatar("PrinceofCalcutta");
    setInitialOdo("");
    setLastServiceOdo("");
    setOilIntervalMonths("6");
    setOilIntervalKm("5000");
    setInsuranceExpiry("");
    setPucExpiry("");
    setRcExpiry("");
    setAvatarTick((n) => n + 1);
    triggerToast("Added to garage!");
  };

  const startEdit = (v: Vehicle) => {
    const vWheeler: WheelerType =
      v.wheeler_type === "2-Wheeler" ? "2-Wheeler" : "4-Wheeler";
    setEditingId(v.id);
    setEditName(v.name);
    setEditPlate(v.plate);
    setEditYear(v.year !== undefined && v.year !== null ? String(v.year) : "");
    setEditWheelerType(vWheeler);
    setEditServiceInterval(String(v.service_interval_km || 10000));
    setEditOilIntervalMonths(String(v.oil_interval_months ?? 6));
    setEditOilIntervalKm(String(v.oil_interval_km ?? 5000));
    setEditAvatar(resolveVehicleAvatar(v));
    setEditInsuranceExpiry(v.insurance_expiry || "");
    setEditPucExpiry(v.puc_expiry || "");
    setEditRcExpiry(v.rc_expiry || "");
    setEditError("");
  };

  const saveEdit = async (id: string) => {
    setEditError("");
    const cleanName = editName.trim();
    const cleanPlate = editPlate.replace(/[\s-]/g, "").toUpperCase();
    const parsedYear = Number(editYear);
    const parsedOilMonths = Math.max(1, Number(editOilIntervalMonths) || 6);
    const parsedOilKm = Math.max(100, Number(editOilIntervalKm) || 5000);

    if (
      !cleanName ||
      !cleanPlate ||
      !editYear.trim() ||
      Number.isNaN(parsedYear) ||
      parsedYear < 1980 ||
      parsedYear > 2030 ||
      !editServiceInterval.trim()
    ) {
      setEditError(
        "Name, plate, valid year (1980–2030), and service interval are required.",
      );
      return;
    }

    if (!isValidIndianPlate(cleanPlate)) {
      setEditError("Invalid Indian State or BH number plate.");
      return;
    }

    saveVehicleAvatar(id, editAvatar);

    try {
      await updateVehicle(id, {
        name: cleanName,
        plate: cleanPlate,
        year: parsedYear,
        wheeler_type: editWheelerType,
        service_interval_km: Number(editServiceInterval),
        oil_interval_months: parsedOilMonths,
        oil_interval_km: parsedOilKm,
        insurance_expiry: editInsuranceExpiry || "",
        puc_expiry: editPucExpiry || "",
        rc_expiry: editRcExpiry || "",
        avatar: editAvatar,
      } as Partial<Vehicle>);
    } catch {
      updateVehicle(id, {
        name: cleanName,
        plate: cleanPlate,
        year: parsedYear,
        wheeler_type: editWheelerType,
        service_interval_km: Number(editServiceInterval),
        oil_interval_months: parsedOilMonths,
        oil_interval_km: parsedOilKm,
        insurance_expiry: editInsuranceExpiry || "",
        puc_expiry: editPucExpiry || "",
        rc_expiry: editRcExpiry || "",
      });
    }

    setEditingId(null);
    setAvatarTick((n) => n + 1);
    triggerToast("Vehicle modded, run from RTO!");
  };

  const inputClass =
    "flex items-center w-full h-11 mt-1.5 px-3.5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] text-[16px] sm:text-sm font-medium leading-none appearance-none focus:outline-none";

  const renderAvatarPickerGrid = (
    presets: typeof AVATAR_PRESETS,
    current: VehicleAvatarKey,
    onSelect: (key: VehicleAvatarKey) => void,
    compact = false,
  ) => (
    <div
      className={`grid ${
        compact ? "grid-cols-2 gap-2" : "grid-cols-2 sm:grid-cols-3 gap-2.5"
      } mt-1.5`}
    >
      {presets.map((preset) => {
        const active = current === preset.key;
        return (
          <button
            key={preset.key}
            type="button"
            onClick={() => onSelect(preset.key)}
            className={`p-2 rounded-2xl border text-left transition flex items-center gap-2.5 cursor-pointer ${
              active
                ? "bg-[#0e84eb]/15 border-[#0e84eb] ring-2 ring-[#0e84eb]/40"
                : "bg-[var(--accent-secondary)] border-[var(--border-color)] hover:brightness-105"
            }`}
          >
            <img
              src={preset.src}
              alt={preset.title}
              className={`${
                compact ? "w-10 h-10" : "w-12 h-12"
              } rounded-xl bg-white object-contain p-0.5 border border-black/10 shrink-0`}
            />
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-black leading-tight line-clamp-2 break-words">
                {preset.title}
              </div>
              {!compact && (
                <div className="text-[10px] font-semibold text-[var(--text-muted)] leading-tight line-clamp-2 break-words mt-0.5">
                  {preset.subtitle}
                </div>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="space-y-6">
      {toastMessage && (
        <div className="fixed top-20 right-4 z-50 glass-popover px-4 py-3 flex items-center gap-2 text-xs font-black animate-in fade-in slide-in-from-top-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      <div>
        <h1 className="text-2xl font-black">My Garage</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Manage your vehicles, Hard Compound hero avatars, service &amp; engine
          oil intervals, and Insurance / PUC / RC renewal dates.
        </p>
      </div>

      {vehicles.length > 0 && (
        <div className="flex gap-4 overflow-x-auto snap-x snap-mandatory pb-2 no-scrollbar">
          {vehicles.map((v) => {
            const isActive = activeVehicle?.id === v.id;
            const isEditing = editingId === v.id;
            const currentCardAvatar = resolveVehicleAvatar(v);

            return (
              <div
                key={`${v.id}-${avatarTick}`}
                className={`funky-card p-5 space-y-3 shrink-0 w-[300px] sm:w-[340px] snap-start transition-all ${
                  isActive
                    ? enhancedTheme
                      ? "border-2 border-emerald-500/80 dark:border-emerald-400/80 ring-2 ring-emerald-500/20"
                      : "border-2 border-[#0e84eb] dark:border-[#3898ec] ring-2 ring-[#0e84eb]/25"
                    : ""
                }`}
              >
                {isEditing ? (
                  <div className="space-y-2.5">
                    <div>
                      <label className="text-[11px] font-bold">Nickname</label>
                      <input
                        required
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="Vehicle Nickname"
                        className={inputClass}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[11px] font-bold">Plate</label>
                        <input
                          required
                          value={editPlate}
                          onChange={(e) =>
                            setEditPlate(e.target.value.toUpperCase())
                          }
                          placeholder="25BH0980T"
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold">Year</label>
                        <input
                          required
                          type="number"
                          min="1980"
                          max="2030"
                          value={editYear}
                          onChange={(e) => setEditYear(e.target.value)}
                          placeholder="2025"
                          className={inputClass}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold">
                        Service (km)
                      </label>
                      <input
                        required
                        type="number"
                        value={editServiceInterval}
                        onChange={(e) => setEditServiceInterval(e.target.value)}
                        placeholder="10000"
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-bold">Category</label>
                      <div className="grid grid-cols-2 gap-2 mt-1.5">
                        {(["4-Wheeler", "2-Wheeler"] as WheelerType[]).map(
                          (cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => handleEditWheelerChange(cat)}
                              className={`py-2 rounded-full text-xs font-extrabold cursor-pointer ${
                                editWheelerType === cat
                                  ? "funky-btn-primary"
                                  : "funky-btn bg-[var(--accent-secondary)]"
                              }`}
                            >
                              {cat}
                            </button>
                          ),
                        )}
                      </div>
                    </div>

                    <div className="pt-1 border-t border-[var(--border-subtle)]">
                      <label className="text-[11px] font-extrabold flex items-center gap-1 text-[#025cbc] dark:text-[#3898ec]">
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Hero Avatar (Hard Compound)</span>
                      </label>
                      {renderAvatarPickerGrid(
                        editPresets,
                        editAvatar,
                        setEditAvatar,
                        true,
                      )}
                    </div>

                    <div className="pt-1 border-t border-[var(--border-subtle)] space-y-2">
                      <div className="text-[11px] font-extrabold flex items-center gap-1 text-[#025cbc] dark:text-[#3898ec]">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Oil Interval &amp; Compliance Dates</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[11px] font-bold">
                            Oil Months
                          </label>
                          <input
                            type="number"
                            min="1"
                            max="60"
                            value={editOilIntervalMonths}
                            onChange={(e) =>
                              setEditOilIntervalMonths(e.target.value)
                            }
                            placeholder="6"
                            className={inputClass}
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold">
                            Oil km
                          </label>
                          <input
                            type="number"
                            min="100"
                            step="100"
                            value={editOilIntervalKm}
                            onChange={(e) =>
                              setEditOilIntervalKm(e.target.value)
                            }
                            placeholder="5000"
                            className={inputClass}
                          />
                        </div>
                      </div>
                      <div>
                        <label className="text-[11px] font-bold">
                          Insurance Expiry
                        </label>
                        <input
                          type="date"
                          value={editInsuranceExpiry}
                          onChange={(e) =>
                            setEditInsuranceExpiry(e.target.value)
                          }
                          className={inputClass}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[11px] font-bold">
                            PUC Expiry
                          </label>
                          <input
                            type="date"
                            value={editPucExpiry}
                            onChange={(e) => setEditPucExpiry(e.target.value)}
                            className={inputClass}
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold">
                            RC / Fitness
                          </label>
                          <input
                            type="date"
                            value={editRcExpiry}
                            onChange={(e) => setEditRcExpiry(e.target.value)}
                            className={inputClass}
                          />
                        </div>
                      </div>
                    </div>

                    {editError && (
                      <p className="text-[11px] font-bold text-red-500">
                        {editError}
                      </p>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => saveEdit(v.id)}
                        className="funky-btn-primary px-3.5 py-1.5 rounded-full text-xs font-black flex items-center gap-1 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" /> Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="funky-btn px-3 py-1.5 rounded-full bg-[var(--accent-secondary)] text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" /> Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <div className="relative flex items-center min-w-0 flex-1">
                        {enhancedTheme && (
                          <div
                            style={{
                              WebkitMaskImage:
                                "linear-gradient(to right, #000 52%, transparent 100%)",
                              maskImage:
                                "linear-gradient(to right, #000 52%, transparent 100%)",
                            }}
                            className="w-24 h-16 flex items-center justify-start shrink-0 [&_img]:!w-full [&_img]:!h-full [&_img]:!max-w-none [&_img]:!object-cover [&_img]:!object-left [&_div]:!w-full [&_div]:!h-full [&_div]:!max-w-none [&_div]:!flex [&_div]:!items-center [&_div]:!justify-start"
                          >
                            <VehicleAvatar
                              avatarKey={currentCardAvatar}
                              vehicleId={v.id}
                              className="!w-full !h-full !max-w-none !object-cover !object-left"
                            />
                          </div>
                        )}
                        <div className="min-w-0 flex-1 pl-1">
                          <div className="text-[11px] font-extrabold text-[var(--text-muted)] truncate">
                            {v.plate || "NO PLATE"} • {v.fuel_type}
                          </div>
                          <h3 className="text-lg font-black leading-snug truncate">
                            {v.name}
                          </h3>
                          <p className="text-xs text-[var(--text-muted)] truncate">
                            {v.manufacturer || v.wheeler_type} • {v.year}
                          </p>
                        </div>
                      </div>

                      {isActive ? (
                        <span
                          className={
                            enhancedTheme
                              ? "shrink-0 px-2.5 py-1 rounded-full text-[10px] font-black inline-flex items-center gap-1 text-white bg-gradient-to-r from-[#0e84eb] via-indigo-500 to-emerald-500 shadow-sm border border-white/25"
                              : "funky-btn-primary shrink-0 px-2.5 py-1 rounded-full text-[10px] font-black inline-flex items-center gap-1"
                          }
                        >
                          <Check className="w-3 h-3 stroke-[2.75]" />
                          <span>Active</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setActiveVehicleId(v.id)}
                          className="funky-btn shrink-0 px-3 py-1 rounded-full bg-[var(--accent-secondary)] text-[11px] font-extrabold cursor-pointer"
                        >
                          Select
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                      <span className="px-2.5 py-0.5 rounded-full bg-[var(--accent-secondary)] border border-[var(--border-color)]">
                        Oil: {v.oil_interval_months ?? 6}m /{" "}
                        {(v.oil_interval_km ?? 5000).toLocaleString()} km
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-[var(--accent-secondary)] border border-[var(--border-color)]">
                        Ins: {v.insurance_expiry || "Not set"}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-[var(--accent-secondary)] border border-[var(--border-color)]">
                        PUC: {v.puc_expiry || "Not set"}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-[var(--accent-secondary)] border border-[var(--border-color)]">
                        RC: {v.rc_expiry || "Not set"}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[var(--border-subtle)] text-xs">
                      <span className="font-semibold text-[var(--text-muted)] truncate">
                        Every{" "}
                        {(v.service_interval_km || 10000).toLocaleString()} km
                      </span>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEdit(v)}
                          title="Edit Vehicle, Avatar & Renewal Dates"
                          aria-label="Edit Vehicle"
                          className="funky-btn p-2 rounded-full bg-[var(--accent-secondary)] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (confirm(`Remove ${v.name} from your garage?`)) {
                              deleteVehicle(v.id);
                              triggerToast("Vehicle removed");
                            }
                          }}
                          title="Delete Vehicle"
                          aria-label="Delete Vehicle"
                          className="funky-btn p-2 rounded-full bg-[var(--accent-secondary)] text-red-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      <form
        onSubmit={handleAddVehicle}
        className="funky-card w-full p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-black text-base flex items-center gap-2">
            <Plus className="w-4 h-4" /> Add New Vehicle
          </h2>
          <span className="text-[11px] font-bold text-[var(--text-muted)]">
- Required fields
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-bold">i. Vehicle Nickname *</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Daily Commuter"
              className={inputClass}
            />
          </div>
          <div>
            <label className="text-xs font-bold">
              ii. Indian Number Plate (State or BH) *
            </label>
            <input
              required
              value={plate}
              onChange={(e) => setPlate(e.target.value.toUpperCase())}
              placeholder="e.g., MH01AB1234"
              className={inputClass}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-bold">
              iii. Manufacturer / Model *
            </label>
            <input
              required
              value={manufacturer}
              onChange={(e) => setManufacturer(e.target.value)}
              placeholder="e.g., Honda City"
              className={inputClass}
            />
          </div>
          <div>
            <label className="text-xs font-bold">iv. Year *</label>
            <input
              required
              type="number"
              min="1980"
              max="2030"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              placeholder="e.g., 2024"
              className={inputClass}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-bold">
              v. Service Interval (km) *
            </label>
            <input
              required
              type="number"
              min="500"
              value={serviceInterval}
              onChange={(e) => setServiceInterval(e.target.value)}
              placeholder="e.g., 10000"
              className={inputClass}
            />
          </div>
          <div>
            <label className="text-xs font-bold">
              vi. Fuel Type or Electric *
            </label>
            <select
              required
              value={fuelType}
              onChange={(e) => setFuelType(e.target.value as PowertrainType)}
              className={inputClass}
            >
              {(
                [
                  "Petrol",
                  "Diesel",
                  "CNG",
                  "Hybrid",
                  "Electric",
                ] as PowertrainType[]
              ).map((ft) => (
                <option key={ft} value={ft} className="bg-[var(--bg-main)]">
                  {ft}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="text-xs font-bold">vii. Vehicle Category *</label>
          <div className="grid grid-cols-2 gap-2.5 mt-1.5">
            {(["4-Wheeler", "2-Wheeler"] as WheelerType[]).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => handleWheelerChange(cat)}
                className={`py-2.5 rounded-full text-xs font-extrabold cursor-pointer ${
                  wheelerType === cat
                    ? "funky-btn-primary"
                    : "funky-btn bg-[var(--accent-secondary)]"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="pt-2 border-t border-[var(--border-subtle)]">
          <label className="text-xs font-extrabold flex items-center gap-1.5 text-[#025cbc] dark:text-[#3898ec]">
            <Sparkles className="w-4 h-4" />
            <span>Hero Avatar (Visible on Hard Compound)</span>
          </label>
          {renderAvatarPickerGrid(
            addPresets,
            selectedAvatar,
            setSelectedAvatar,
            false,
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-bold">
              viii. Current Odometer (km) *
            </label>
            <input
              required
              type="number"
              min="0"
              value={initialOdo}
              onChange={(e) => setInitialOdo(e.target.value)}
              placeholder="e.g., 15000"
              className={inputClass}
            />
          </div>
          <div>
            <label className="text-xs font-bold">
              ix. Last Service Odometer (km) *
            </label>
            <input
              required
              type="number"
              min="0"
              value={lastServiceOdo}
              onChange={(e) => setLastServiceOdo(e.target.value)}
              placeholder="e.g., 10000"
              className={inputClass}
            />
          </div>
        </div>

        <div className="pt-2 border-t border-[var(--border-subtle)] space-y-3">
          <div className="text-xs font-extrabold flex items-center gap-1.5 text-[#025cbc] dark:text-[#3898ec]">
            <ShieldCheck className="w-4 h-4" />
            <span>
              Engine Oil Interval &amp; Compliance Dates (Whichever Comes First)
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold">
                Engine Oil Interval (Months)
              </label>
              <input
                type="number"
                min="1"
                max="60"
                value={oilIntervalMonths}
                onChange={(e) => setOilIntervalMonths(e.target.value)}
                placeholder="6"
                className={inputClass}
              />
            </div>
            <div>
              <label className="text-xs font-bold">
                Engine Oil Interval (km)
              </label>
              <input
                type="number"
                min="100"
                step="100"
                value={oilIntervalKm}
                onChange={(e) => setOilIntervalKm(e.target.value)}
                placeholder="5000"
                className={inputClass}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-bold">Insurance Expiry</label>
              <input
                type="date"
                value={insuranceExpiry}
                onChange={(e) => setInsuranceExpiry(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label className="text-xs font-bold">PUC Expiry</label>
              <input
                type="date"
                value={pucExpiry}
                onChange={(e) => setPucExpiry(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label className="text-xs font-bold">RC / Fitness Expiry</label>
              <input
                type="date"
                value={rcExpiry}
                onChange={(e) => setRcExpiry(e.target.value)}
                className={inputClass}
              />
            </div>
          </div>
        </div>

        {formError && (
          <p className="text-xs font-bold text-red-500">{formError}</p>
        )}

        <button
          type="submit"
          className="funky-btn-primary px-6 py-3 rounded-full font-black text-xs cursor-pointer"
        >
          Add Vehicle to Garage
        </button>
      </form>
    </div>
  );
}