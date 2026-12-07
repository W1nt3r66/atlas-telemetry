import { useEffect, useState } from "react";

export interface WashWeatherSnapshot {
  temperatureC: number;
  humidityPct: number;
  precipitationMm: number;
  upcomingRainMm: number;
  fetchedAt: number;
  coords?: {
    latitude: number;
    longitude: number;
  };
}

export interface WashScheduleResult {
  intervalDays: number;
  seasonLabel: string;
  rustTip: string;
  source: "gps-weather" | "seasonal-fallback";
}

const WEATHER_CACHE_KEY = "atlas_live_wash_weather_v2";
const WEATHER_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

function getMonthlyWashBaseline(month: number): {
  baseDays: number;
  seasonName: string;
  rustTip: string;
} {
  // Peak Monsoon (Jul, Aug, Sep)
  if (month >= 7 && month <= 9) {
    return {
      baseDays: 21,
      seasonName: "Monsoon",
      rustTip:
        "3-week monsoon cycle avoids trapping wash water in humid seams while clearing NH16 mud.",
    };
  }

  // Shoulder Monsoon (Jun, Oct)
  if (month === 6 || month === 10) {
    return {
      baseDays: 25,
      seasonName: month === 6 ? "Pre-Monsoon" : "Post-Monsoon",
      rustTip:
        "Flush wheel arches and underbody silt thoroughly; dry door sills to prevent moisture trapping.",
    };
  }

  // Spring & Kalboishakhi Squalls (Mar, Apr, May)
  if (month >= 3 && month <= 5) {
    return {
      baseDays: 28,
      seasonName: "Summer",
      rustTip:
        "Warm air dries seams quickly—rinse off squall mud and traffic soot monthly.",
    };
  }

  // Dry Winter (Nov, Dec, Jan, Feb)
  return {
    baseDays: 30,
    seasonName: "Winter",
    rustTip:
      "Low winter humidity lets crevices air-dry fast; use a dry microfiber duster for NH16 dust.",
  };
}

export function getTamlukWashIntervalDays(
  date = new Date(),
  weather?: WashWeatherSnapshot | null,
): WashScheduleResult {
  const month = date.getMonth() + 1;
  const { baseDays, seasonName, rustTip } = getMonthlyWashBaseline(month);

  if (weather && !Number.isNaN(weather.humidityPct)) {
    const isRainingNow = (weather.precipitationMm || 0) >= 0.5;
    const isHeavyRainExpected = (weather.upcomingRainMm || 0) >= 5;

    if (isRainingNow || isHeavyRainExpected) {
      const adjusted = Math.max(14, baseDays - 3);
      return {
        intervalDays: adjusted,
        seasonLabel: `Rain • ${adjusted}d cycle`,
        rustTip:
          "Rain detected—skip washing during downpours and rinse wheel arches once roads dry.",
        source: "gps-weather",
      };
    }

    // Gentle +4d dry-winter stretch only when air is genuinely dry (< 60% RH) in Nov–Feb
    const isDryWinter = month >= 11 || month <= 2;
    if (
      isDryWinter &&
      weather.humidityPct < 60 &&
      (weather.precipitationMm || 0) === 0
    ) {
      const adjusted = baseDays + 4;
      return {
        intervalDays: adjusted,
        seasonLabel: `Dry ${Math.round(weather.humidityPct)}% • ${adjusted}d`,
        rustTip,
        source: "gps-weather",
      };
    }

    return {
      intervalDays: baseDays,
      seasonLabel: `${seasonName} • ${baseDays}d`,
      rustTip,
      source: "gps-weather",
    };
  }

  return {
    intervalDays: baseDays,
    seasonLabel: `${seasonName} • ${baseDays}d`,
    rustTip,
    source: "seasonal-fallback",
  };
}

function parseLocalMidnight(dateInput?: string | Date | null): Date {
  if (dateInput instanceof Date && !Number.isNaN(dateInput.getTime())) {
    return new Date(
      dateInput.getFullYear(),
      dateInput.getMonth(),
      dateInput.getDate(),
    );
  }
  if (typeof dateInput === "string" && dateInput.trim()) {
    const datePart = dateInput.trim().slice(0, 10);
    const parsed = new Date(`${datePart}T00:00:00`);
    if (!Number.isNaN(parsed.getTime())) {
      return new Date(
        parsed.getFullYear(),
        parsed.getMonth(),
        parsed.getDate(),
      );
    }
  }
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function readCachedWeather(): WashWeatherSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WashWeatherSnapshot;
    if (!parsed || typeof parsed.fetchedAt !== "number") return null;
    if (Date.now() - parsed.fetchedAt > WEATHER_CACHE_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedWeather(snapshot: WashWeatherSnapshot): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function getCurrentPositionCoords(): Promise<{
  latitude: number;
  longitude: number;
}> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("geolocation" in navigator)) {
      reject(new Error("Geolocation unavailable"));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        });
      },
      (err) => reject(err),
      {
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: WEATHER_CACHE_TTL_MS,
      },
    );
  });
}

export async function fetchLiveWashWeather(
  forceRefresh = false,
): Promise<WashWeatherSnapshot | null> {
  if (!forceRefresh) {
    const cached = readCachedWeather();
    if (cached) return cached;
  }

  try {
    const coords = await getCurrentPositionCoords();
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(coords.latitude.toFixed(4))}` +
      `&longitude=${encodeURIComponent(coords.longitude.toFixed(4))}` +
      `&current=temperature_2m,relative_humidity_2m,precipitation` +
      `&hourly=precipitation` +
      `&forecast_days=2&timezone=auto`;

    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return readCachedWeather();

    const data = await res.json();
    const current = data?.current || {};
    const hourlyPrecip: number[] = Array.isArray(data?.hourly?.precipitation)
      ? data.hourly.precipitation
          .slice(0, 24)
          .map((n: unknown) => Number(n) || 0)
      : [];

    const upcomingRainMm = hourlyPrecip.reduce((sum, mm) => sum + mm, 0);

    const snapshot: WashWeatherSnapshot = {
      temperatureC: Number(current.temperature_2m ?? 26),
      humidityPct: Number(current.relative_humidity_2m ?? 65),
      precipitationMm: Number(current.precipitation ?? 0),
      upcomingRainMm,
      fetchedAt: Date.now(),
      coords,
    };

    writeCachedWeather(snapshot);
    return snapshot;
  } catch {
    return readCachedWeather();
  }
}

export function useLiveWashWeather(): WashWeatherSnapshot | null {
  const [weather, setWeather] = useState<WashWeatherSnapshot | null>(() =>
    readCachedWeather(),
  );

  useEffect(() => {
    let active = true;
    void fetchLiveWashWeather(false).then((data) => {
      if (active && data) {
        setWeather(data);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  return weather;
}

export function calculateMaintenanceStatus(
  vehicle: any,
  currentOdo: number,
  liveWeather?: WashWeatherSnapshot | null,
) {
  const now = new Date();
  const todayMidnight = parseLocalMidnight(now);
  const effectiveWeather = liveWeather ?? readCachedWeather();

  const lastWashMidnight = parseLocalMidnight(vehicle?.last_wash_date || now);
  const { intervalDays, seasonLabel, rustTip, source } =
    getTamlukWashIntervalDays(now, effectiveWeather);

  const daysSinceWash = Math.max(
    0,
    Math.round(
      (todayMidnight.getTime() - lastWashMidnight.getTime()) /
        (1000 * 3600 * 24),
    ),
  );
  const washDaysLeft = Math.max(0, intervalDays - daysSinceWash);

  const lastServiceMidnight = parseLocalMidnight(
    vehicle?.last_service_date || now,
  );
  const daysSinceService = Math.max(
    0,
    Math.round(
      (todayMidnight.getTime() - lastServiceMidnight.getTime()) /
        (1000 * 3600 * 24),
    ),
  );
  const serviceDaysLeft =
    (vehicle?.service_interval_days || 365) - daysSinceService;

  const kmSinceService = Math.max(
    0,
    currentOdo - (vehicle?.last_service_odo || 0),
  );
  const serviceKmLeft =
    (vehicle?.service_interval_km || 10000) - kmSinceService;

  const isWashRed = washDaysLeft <= 2;
  const isWashAmber = !isWashRed && washDaysLeft <= 7;

  const isServiceRed =
    serviceKmLeft <= 100 || serviceKmLeft <= 0 || serviceDaysLeft <= 0;
  const isServiceAmber = !isServiceRed && serviceKmLeft <= 500;

  return {
    washDaysLeft,
    washInterval: intervalDays,
    seasonLabel,
    rustTip,
    washScheduleSource: source,
    serviceDaysLeft,
    serviceKmLeft,
    isWashDue: isWashRed,
    isWashRed,
    isWashAmber,
    isServiceDue: isServiceRed,
    isServiceRed,
    isServiceAmber,
  };
}