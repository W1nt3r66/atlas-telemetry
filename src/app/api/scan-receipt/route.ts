import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";

const PROMPT_TEXT = `Extract vehicle/fuel/expense fields from this photo (either a fuel/service/expense receipt or a car/bike dashboard/odometer cluster).
Return ONLY valid JSON with these exact keys (use null if not clearly visible):
{
  "amount": number | null,
  "fuel_liters": number | null,
  "odo_reading": number | null,
  "date": "YYYY-MM-DD" | null,
  "notes": string | null
}
Rules:
- "amount": total fueling/bill amount in INR as a number (e.g. for "Fueling Amt: ₹500.00" -> 500). Do NOT use rate/liter (e.g. 122.59) or transaction IDs.
- "fuel_liters": fuel volume in liters as a number (e.g. for "Volume(Ltr.): 4.08" -> 4.08).
- "odo_reading": total odometer reading in km as an integer (e.g. for "11022 km" -> 11022). Do NOT use clock time (like 20:21) or speedometer/RPM.
- "date": convert DD-MM-YYYY or DD-MM-YY (like 06-12-2026) to YYYY-MM-DD (2026-12-06).
- "notes": clean station/merchant name + product/item if available (e.g. "BP Rajarhat • SPEED"), no stray quotes or OCR noise, max 60 chars.`;

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const imageBase64 = String(body?.imageBase64 || "");
    const mimeType = String(body?.mimeType || "image/jpeg");

    const apiKey = (
      process.env.GEMINI_API_KEY ||
      process.env.NEXT_PUBLIC_GEMINI_API_KEY ||
      ""
    ).trim();

    if (!apiKey) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY is missing on server", source: "ocr_fallback" },
        { status: 503 },
      );
    }

    if (!imageBase64) {
      return NextResponse.json(
        { error: "No image payload received", source: "ocr_fallback" },
        { status: 400 },
      );
    }

    const cleanBase64 = imageBase64.includes(",")
      ? imageBase64.split(",")[1]
      : imageBase64;

    const ai = new GoogleGenAI({ apiKey });
    const modelsToTry = ["gemini-2.5-flash", "gemini-2.5-flash-lite"];

    let rawText = "";
    let primaryError = "";

    for (const modelName of modelsToTry) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: [
            {
              role: "user",
              parts: [
                {
                  inlineData: {
                    mimeType,
                    data: cleanBase64,
                  },
                },
                { text: PROMPT_TEXT },
              ],
            },
          ],
          config: {
            responseMimeType: "application/json",
            temperature: 0.1,
          },
        });
        rawText = response.text || "";
        if (rawText) break;
      } catch (err) {
        if (!primaryError) {
          primaryError = `${modelName}: ${err instanceof Error ? err.message : String(err)}`;
        }
      }
    }

    if (!rawText) {
      return NextResponse.json(
        { error: primaryError || "Vision model failed", source: "ocr_fallback" },
        { status: 502 },
      );
    }

    const cleanedJson = rawText
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/```\s*$/i, "")
      .trim();

    const parsed = JSON.parse(cleanedJson);

    return NextResponse.json({
      source: "gemini",
      amount:
        typeof parsed.amount === "number" && parsed.amount > 0
          ? parsed.amount
          : null,
      fuel_liters:
        typeof parsed.fuel_liters === "number" && parsed.fuel_liters > 0
          ? parsed.fuel_liters
          : null,
      odo_reading:
        typeof parsed.odo_reading === "number" && parsed.odo_reading > 0
          ? Math.round(parsed.odo_reading)
          : null,
      date: typeof parsed.date === "string" ? parsed.date : null,
      notes: typeof parsed.notes === "string" ? parsed.notes.slice(0, 60) : null,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Vision scan failed";
    return NextResponse.json(
      { error: msg, source: "ocr_fallback" },
      { status: 500 },
    );
  }
}