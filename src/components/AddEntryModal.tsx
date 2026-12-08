"use client";

import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { createWorker } from "tesseract.js";
import { useApp, Vehicle } from "@/context/AppContext";
import { useDashboardTheme } from "@/hooks/useDashboardTheme";
import {
  X,
  Fuel,
  Receipt,
  Wrench,
  Droplets,
  Camera,
  Image as ImageIcon,
  Loader2,
  ChevronDown,
} from "lucide-react";

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

const DRAFT_STORAGE_KEY = "atlas_add_entry_draft_v1";
const DEFAULT_EXPENSE_CATEGORIES = [
  "Accessories",
  "Oil Change",
  "PUCC",
  "Insurance",
  "Toll / FASTag",
  "Parking",
  "Repair",
  "Other",
] as const;

function getTodayDateString(): string {
  return new Date().toISOString().split("T")[0];
}

function addMonthsToDateString(dateStr: string, monthsToAdd: number): string {
  const base = dateStr ? new Date(`${dateStr}T00:00:00`) : new Date();
  if (Number.isNaN(base.getTime())) return getTodayDateString();
  base.setMonth(base.getMonth() + monthsToAdd);
  const yyyy = base.getFullYear();
  const mm = String(base.getMonth() + 1).padStart(2, "0");
  const dd = String(base.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function clearPersistedEntryDraft() {
  try {
    window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    window.sessionStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read photo file."));
    reader.readAsDataURL(file);
  });
}

async function prepareImageForOcr(file: File): Promise<string> {
  const rawDataUrl = await readFileAsDataUrl(file);

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1400;
        let { width, height } = img;
        if (!width || !height) {
          resolve(rawDataUrl);
          return;
        }
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.filter = "contrast(1.35) brightness(1.05)";
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.88));
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

function sanitizeNoteText(raw: string): string {
  return raw
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

function parseOcrText(text: string) {
  const clean = text.replace(/\s+/g, " ");

  const amountMatch =
    clean.match(
      /(?:fueling\s*amt|total\s*amt|grand\s*total|net\s*amount|total|amount|₹|rs\.?|inr)\s*[:\-]?\s*₹?\s*(\d[\d,]*(?:\.\d{1,2})?)/i,
    ) || clean.match(/₹\s*(\d[\d,]*(?:\.\d{1,2})?)/i);
  const amount = amountMatch ? Number(amountMatch[1].replace(/,/g, "")) : null;

  const litersMatch =
    clean.match(
      /(?:volume\s*\(?l(?:tr|itres?|iters?)?\)?|vol(?:ume)?|qty|quantity|litres?|liters?|ltrs?)\s*[:\-]?\s*(\d+(?:\.\d{1,2})?)/i,
    ) ||
    clean.match(/(\d+(?:\.\d{1,2})?)\s*(?:l|ltr|ltrs|litres?|liters?)\b/i);
  const fuel_liters = litersMatch ? Number(litersMatch[1]) : null;

  const odoMatch =
    clean.match(/\b(\d{3,7})\s*km\b/i) ||
    clean.match(/\b(?:odo|odometer|km)\s*[:\-]?\s*(\d{3,7})\b/i);
  const odo_reading = odoMatch ? Number(odoMatch[1].replace(/,/g, "")) : null;

  let date: string | null = null;
  const isoMatch = clean.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    date = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  } else {
    const dmyMatch = clean.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})\b/);
    if (dmyMatch) {
      const dd = dmyMatch[1].padStart(2, "0");
      const mm = dmyMatch[2].padStart(2, "0");
      date = `${dmyMatch[3]}-${mm}-${dd}`;
    } else {
      const shortDmy = clean.match(/\b(\d{1,2})-(\d{1,2})-(\d{2})\b/);
      if (shortDmy) {
        const dd = shortDmy[1].padStart(2, "0");
        const mm = shortDmy[2].padStart(2, "0");
        date = `20${shortDmy[3]}-${mm}-${dd}`;
      }
    }
  }

  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length >= 3);
  const stationLine = lines.find((l) =>
    /\b(bp|bharat|hp|iocl|indian\s*oil|shell|reliance|nayara|jio)\b/i.test(l),
  );
  const productMatch = clean.match(/\bproduct\s*[:\-]?\s*([a-z0-9]+)/i);
  const notes = stationLine
    ? sanitizeNoteText(
        productMatch ? `${stationLine} • ${productMatch[1]}` : stationLine,
      )
    : lines[0]
      ? sanitizeNoteText(lines[0])
      : null;

  return {
    amount: amount && amount > 0 ? amount : null,
    fuel_liters: fuel_liters && fuel_liters > 0 ? fuel_liters : null,
    odo_reading: odo_reading && odo_reading > 0 ? odo_reading : null,
    date,
    notes: notes || null,
  };
}

function sanitizePositiveNumber(raw: string): string {
  if (raw === "") return "";
  const cleaned = raw.replace(/-/g, "");
  const num = Number(cleaned);
  if (Number.isNaN(num) || num < 0) return "";
  return cleaned;
}

export default function AddEntryModal({ isOpen, onClose }: Props) {
  const { activeVehicle, logs, addLog } = useApp();
  useDashboardTheme();
  const [entryType, setEntryType] = useState<
    "fuel" | "expense" | "service" | "wash"
  >("fuel");
  const [date, setDate] = useState<string>(() => getTodayDateString());
  const [amount, setAmount] = useState("");
  const [fuelLiters, setFuelLiters] = useState("");
  const [isFullTank, setIsFullTank] = useState(true);
  const [odoReading, setOdoReading] = useState("");
  const [category, setCategory] = useState<string>(DEFAULT_EXPENSE_CATEGORIES[0]);
  const [renewalExpiryDate, setRenewalExpiryDate] = useState<string>("");
  const [notes, setNotes] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [hasPhotoOrScan, setHasPhotoOrScan] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState<string | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const expenseCategories = useMemo(() => {
    const list: string[] = [...DEFAULT_EXPENSE_CATEGORIES];
    const seen = new Set(list.map((c) => c.toLowerCase()));

    for (const log of logs) {
      if (log.type !== "expense") continue;
      const cat = String(log.category || "").trim();
      if (!cat) continue;
      const lower = cat.toLowerCase();
      if (
        lower === "fuel" ||
        lower === "wash" ||
        lower === "service" ||
        lower === "puc"
      ) {
        continue;
      }
      if (!seen.has(lower)) {
        seen.add(lower);
        list.push(cat);
      }
    }

    return list;
  }, [logs]);

  const resetAllFields = useCallback(() => {
    setEntryType("fuel");
    setDate(getTodayDateString());
    setAmount("");
    setFuelLiters("");
    setIsFullTank(true);
    setOdoReading("");
    setCategory(DEFAULT_EXPENSE_CATEGORIES[0]);
    setRenewalExpiryDate("");
    setNotes("");
    setSubmitError(null);
    setSubmitting(false);
    setHasPhotoOrScan(false);
    setScanStatus(null);
    if (cameraInputRef.current) cameraInputRef.current.value = "";
    if (galleryInputRef.current) galleryInputRef.current.value = "";
    clearPersistedEntryDraft();
  }, []);

  useEffect(() => {
    clearPersistedEntryDraft();
    if (isOpen) {
      resetAllFields();
    }
  }, [isOpen, resetAllFields]);

  const handleCategoryChange = (nextCategory: string) => {
    setSubmitError(null);
    setCategory(nextCategory);
    const lower = nextCategory.toLowerCase();
    if (lower === "pucc" || lower === "puc") {
      setRenewalExpiryDate(addMonthsToDateString(date, 6));
    } else if (lower === "insurance") {
      setRenewalExpiryDate(addMonthsToDateString(date, 12));
    } else {
      setRenewalExpiryDate("");
    }
  };

  const handleDismiss = useCallback(() => {
    resetAllFields();
    onClose();
  }, [onClose, resetAllFields]);

  if (!isOpen || !activeVehicle) return null;

  const isRenewalCategory =
    entryType === "expense" &&
    (category.toLowerCase() === "pucc" ||
      category.toLowerCase() === "puc" ||
      category.toLowerCase() === "insurance");

  const isOilChangeCategory =
    entryType === "expense" && category.toLowerCase() === "oil change";

  const hasUnsavedEntries =
    hasPhotoOrScan ||
    Boolean(scanStatus) ||
    amount.trim() !== "" ||
    fuelLiters.trim() !== "" ||
    odoReading.trim() !== "" ||
    notes.trim() !== "" ||
    entryType !== "fuel" ||
    category !== DEFAULT_EXPENSE_CATEGORIES[0] ||
    !isFullTank ||
    date !== getTodayDateString();

  const latestOdo = Math.max(
    Number(activeVehicle.initial_odo || 0),
    ...logs
      .filter((l) => l.vehicle_id === activeVehicle.id)
      .map((l) => Number(l.odo_reading || 0)),
  );

  const odoPlaceholder =
    latestOdo > 0 ? `Last: ${latestOdo.toLocaleString()} km` : "Odometer km";

  const numericOdo = odoReading ? Number(odoReading) : null;
  const isOdoLowerThanLast =
    numericOdo !== null && latestOdo > 0 && numericOdo < latestOdo;

  const applyParsedFields = (parsed: {
    amount?: number | null;
    fuel_liters?: number | null;
    odo_reading?: number | null;
    date?: string | null;
    notes?: string | null;
  }) => {
    let detectedAny = false;

    if (typeof parsed.amount === "number" && parsed.amount > 0) {
      setAmount(String(parsed.amount));
      detectedAny = true;
    }
    if (typeof parsed.fuel_liters === "number" && parsed.fuel_liters > 0) {
      setFuelLiters(String(parsed.fuel_liters));
      detectedAny = true;
    }
    if (typeof parsed.odo_reading === "number" && parsed.odo_reading > 0) {
      setOdoReading(String(Math.round(parsed.odo_reading)));
      detectedAny = true;
    }
    if (parsed.date) {
      setDate(parsed.date);
      detectedAny = true;
    }
    if (parsed.notes) {
      const cleanedNotes = sanitizeNoteText(parsed.notes);
      if (cleanedNotes) {
        setNotes(cleanedNotes);
        detectedAny = true;
      }
    }

    return detectedAny;
  };

  const handleReceiptScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setHasPhotoOrScan(true);
    setScanning(true);
    setScanStatus("Scanning image...");

    let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
    let visionFailureReason = "";

    try {
      const preparedImage = await prepareImageForOcr(file);

      // 1. Try Gemini Vision API route first
      try {
        const visionRes = await fetch("/api/scan-receipt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            imageBase64: preparedImage,
            mimeType: "image/jpeg",
          }),
        });

        const visionData = await visionRes.json().catch(() => ({}));

        if (visionRes.ok) {
          const detectedAny = applyParsedFields(visionData);
          setScanStatus(
            detectedAny
              ? "Extracted via AI Vision — please double-check fields."
              : "AI Vision couldn't find clear numbers — try a closer crop.",
          );
          return;
        }

        visionFailureReason =
          typeof visionData?.error === "string"
            ? visionData.error
            : `HTTP ${visionRes.status}`;
      } catch (err) {
        visionFailureReason =
          err instanceof Error ? err.message : "Network error";
      }

      // 2. Fallback to on-device Tesseract OCR
      worker = await createWorker("eng");
      const {
        data: { text },
      } = await worker.recognize(preparedImage);

      const parsed = parseOcrText(text || "");
      const detectedAny = applyParsedFields(parsed);

      const shortReason = visionFailureReason
        ? ` (${visionFailureReason.slice(0, 140)})`
        : "";

      setScanStatus(
        detectedAny
          ? `Fallback OCR used${shortReason} — please double-check fields.`
          : `Couldn't read numbers clearly${shortReason}.`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Scan failed";
      setScanStatus(`Scan failed: ${msg}`);
    } finally {
      if (worker) {
        await worker.terminate().catch(() => {});
      }
      setScanning(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitError(null);

    const numericAmount = Math.max(0, Number(amount) || 0);
    if (numericAmount <= 0 && entryType !== "wash") {
      setSubmitError("Please enter an amount greater than ₹0.");
      return;
    }

    setSubmitting(true);
    try {
      const resolvedOdo = odoReading ? Math.max(0, Number(odoReading)) : null;

      let vehicleUpdates: Partial<Vehicle> | undefined;
      if (entryType === "expense") {
        const catLower = category.toLowerCase();
        if (catLower === "oil change") {
          vehicleUpdates = {
            last_oil_date: date,
            last_oil_odo: resolvedOdo ?? latestOdo,
          };
        } else if (catLower === "pucc" || catLower === "puc") {
          vehicleUpdates = {
            puc_expiry: renewalExpiryDate || addMonthsToDateString(date, 6),
          };
        } else if (catLower === "insurance") {
          vehicleUpdates = {
            insurance_expiry:
              renewalExpiryDate || addMonthsToDateString(date, 12),
          };
        }
      }

      await addLog(
        {
          vehicle_id: activeVehicle.id,
          type: entryType,
          date,
          created_at: new Date().toISOString(),
          amount: numericAmount,
          fuel_liters:
            entryType === "fuel" && fuelLiters
              ? Math.max(0, Number(fuelLiters))
              : null,
          odo_reading: resolvedOdo,
          is_full_tank: entryType === "fuel" ? isFullTank : undefined,
          category:
            entryType === "fuel"
              ? "Fuel"
              : entryType === "wash"
                ? "Wash"
                : entryType === "service"
                  ? "Service"
                  : category,
          notes: notes.trim(),
        },
        vehicleUpdates,
      );

      resetAllFields();
      onClose();
    } catch (err) {
      setSubmitting(false);
      setSubmitError(
        err instanceof Error ? err.message : "Could not save entry.",
      );
    }
  };

  const inputClass =
    "flex items-center w-full min-w-0 max-w-full h-11 mt-1.5 px-3.5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] text-[16px] sm:text-sm font-medium leading-none appearance-none focus:outline-none focus:ring-2 focus:ring-[#0e84eb]/40";

  const notePlaceholder =
    entryType === "fuel"
      ? "Enter fuel station or grade"
      : entryType === "expense"
        ? isOilChangeCategory
          ? "e.g., Synthetic 10W-30 oil + filter"
          : isRenewalCategory
            ? `e.g., ${category} renewal details`
            : "Enter item or expense details"
        : entryType === "service"
          ? "Enter service details"
          : "Enter wash or detailing notes";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm overflow-y-auto">
      <div className="glass-modal w-full max-w-md p-5 sm:p-6 relative space-y-4 my-auto">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-black leading-tight">Log Activity</h2>
            <p className="text-xs text-[var(--text-muted)] truncate">
              Vehicle: <strong>{activeVehicle.name}</strong> (
              {activeVehicle.plate || "IN12AB3456"})
            </p>
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            className="funky-btn p-2 rounded-full bg-[var(--accent-secondary)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-4 gap-2">
          {[
            { id: "fuel", label: "Fuel", icon: Fuel },
            { id: "expense", label: "Expense", icon: Receipt },
            { id: "service", label: "Service", icon: Wrench },
            { id: "wash", label: "Wash", icon: Droplets },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSubmitError(null);
                setEntryType(id as "fuel" | "expense" | "service" | "wash");
              }}
              className={`py-2.5 px-1.5 rounded-2xl flex flex-col items-center justify-center gap-1 text-xs font-extrabold cursor-pointer ${
                entryType === id
                  ? "funky-btn-primary"
                  : "funky-btn bg-[var(--accent-secondary)] text-[var(--text-main)]"
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="space-y-1.5">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={scanning}
              onClick={() => cameraInputRef.current?.click()}
              className="funky-btn py-2.5 px-3 rounded-2xl bg-[var(--accent-secondary)] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {scanning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Camera className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="truncate">
                {scanning ? "Scanning..." : "Take Photo"}
              </span>
            </button>

            <button
              type="button"
              disabled={scanning}
              onClick={() => galleryInputRef.current?.click()}
              className="funky-btn py-2.5 px-3 rounded-2xl bg-[var(--accent-secondary)] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <ImageIcon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">From Gallery</span>
            </button>
          </div>

          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleReceiptScan}
            className="hidden"
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            onChange={handleReceiptScan}
            className="hidden"
          />

          {scanStatus && (
            <p className="text-[11px] font-bold text-center text-[#025cbc] dark:text-[#3898ec]">
              {scanStatus}
            </p>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0">
              <label className="block text-xs font-bold">Date</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setDate(nextDate);
                  if (isRenewalCategory && nextDate) {
                    const months =
                      category.toLowerCase() === "insurance" ? 12 : 6;
                    setRenewalExpiryDate(
                      addMonthsToDateString(nextDate, months),
                    );
                  }
                }}
                className={inputClass}
              />
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-bold">Amount (₹)</label>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                required={entryType !== "wash"}
                placeholder="Amount in INR"
                value={amount}
                onWheel={(e) => e.currentTarget.blur()}
                onChange={(e) => {
                  setSubmitError(null);
                  setAmount(sanitizePositiveNumber(e.target.value));
                }}
                className={inputClass}
              />
            </div>
          </div>

          {entryType === "fuel" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="min-w-0">
                  <label className="block text-xs font-bold">
                    Fuel Volume (L)
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    required
                    placeholder="Volume in L"
                    value={fuelLiters}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) =>
                      setFuelLiters(sanitizePositiveNumber(e.target.value))
                    }
                    className={inputClass}
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-bold">
                    Odometer (km)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min="0"
                    required
                    placeholder={odoPlaceholder}
                    value={odoReading}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) =>
                      setOdoReading(sanitizePositiveNumber(e.target.value))
                    }
                    className={`${inputClass} ${
                      isOdoLowerThanLast
                        ? "!border-amber-500 ring-2 ring-amber-500/25"
                        : ""
                    }`}
                  />
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={isFullTank}
                onClick={() => setIsFullTank((prev) => !prev)}
                className="funky-btn w-full flex items-center justify-between px-4 py-2.5 rounded-2xl bg-[var(--accent-secondary)] cursor-pointer text-xs font-extrabold"
              >
                <span>
                  {isFullTank
                    ? "Full Tank (Calculates km/l)"
                    : "Partial Fill (Accumulates to next full tank)"}
                </span>
                <span
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
                    isFullTank
                      ? "bg-emerald-600 border-white/40"
                      : "bg-slate-400/40 dark:bg-slate-700 border-white/20"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      isFullTank ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </span>
              </button>
            </>
          )}

          {entryType !== "fuel" && (
            <div className="grid grid-cols-2 gap-3">
              {entryType === "expense" && (
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-1">
                    <label className="block text-xs font-bold">
                      Sub-Category
                    </label>
                    <span className="text-[10px] font-extrabold text-[#025cbc] dark:text-[#3898ec]">
                      {expenseCategories.length} options
                    </span>
                  </div>
                  <div className="relative">
                    <select
                      aria-label="Sub-Category"
                      value={category}
                      onChange={(e) => handleCategoryChange(e.target.value)}
                      className={`${inputClass} pr-9 cursor-pointer`}
                    >
                      {expenseCategories.map((cat) => (
                        <option
                          key={cat}
                          value={cat}
                          className="bg-[var(--bg-main)]"
                        >
                          {cat}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-4 h-4 text-[var(--text-muted)] pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
                  </div>
                </div>
              )}
              <div
                className={
                  entryType === "expense" ? "min-w-0" : "col-span-2 min-w-0"
                }
              >
                <label className="block text-xs font-bold">
                  {isOilChangeCategory
                    ? "Odometer at Change"
                    : "Odometer (optional)"}
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  required={isOilChangeCategory}
                  placeholder={odoPlaceholder}
                  value={odoReading}
                  onWheel={(e) => e.currentTarget.blur()}
                  onChange={(e) =>
                    setOdoReading(sanitizePositiveNumber(e.target.value))
                  }
                  className={`${inputClass} ${
                    isOdoLowerThanLast
                      ? "!border-amber-500 ring-2 ring-amber-500/25"
                      : ""
                  }`}
                />
              </div>
            </div>
          )}

          {isRenewalCategory && (
            <div className="min-w-0">
              <label className="block text-xs font-bold">
                New {category} Valid Until (Resets Warning Light)
              </label>
              <input
                type="date"
                required
                value={renewalExpiryDate}
                min={date}
                onChange={(e) => setRenewalExpiryDate(e.target.value)}
                className={inputClass}
              />
            </div>
          )}

          {isOdoLowerThanLast && (
            <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
              Entered odometer ({numericOdo?.toLocaleString()} km) is below last
              logged ({latestOdo.toLocaleString()} km), which can affect km/l.
            </p>
          )}

          <div className="min-w-0">
            <label className="block text-xs font-bold">
              Notes / Item Details
            </label>
            <input
              type="text"
              placeholder={notePlaceholder}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className={inputClass}
            />
          </div>

          {submitError && (
            <p className="text-xs font-bold text-red-500">{submitError}</p>
          )}

          <div className="mt-2 flex items-center gap-2">
            <button
              type="submit"
              disabled={submitting}
              style={{ width: hasUnsavedEntries ? "70%" : "100%" }}
              className="funky-btn-primary py-3 rounded-full font-black text-sm cursor-pointer transition-all disabled:opacity-50"
            >
              {submitting ? "Saving..." : "Save Entry"}
            </button>

            {hasUnsavedEntries && (
              <button
                type="button"
                onClick={resetAllFields}
                style={{ width: "30%" }}
                className="funky-btn py-3 rounded-full bg-[var(--accent-secondary)] font-extrabold text-sm flex items-center justify-center gap-1 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5 shrink-0" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}