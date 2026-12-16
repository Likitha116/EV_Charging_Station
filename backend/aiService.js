const { GoogleGenAI, Type } = require('@google/genai');
const { Customer, Station, Booking, Session } = require('./seed');

// Active Gemini 3 endpoints (free tier supported)
const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'];

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY is missing in backend/.env.');
    err.status = 500;
    throw err;
  }
  return new GoogleGenAI({ apiKey });
}

async function generateWithFallback(ai, params) {
  let lastError = null;
  for (const model of GEMINI_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await ai.models.generateContent({ ...params, model });
      } catch (err) {
        lastError = err;
        const msg = String(err?.message || '');
        const isTransient =
          err?.status === 503 ||
          err?.status === 429 ||
          msg.includes('503') ||
          msg.includes('429') ||
          msg.includes('UNAVAILABLE') ||
          msg.includes('high demand');
        if (!isTransient) throw err;
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

function safeParseJson(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

let cachedForecast = null;
let cachedForecastAt = 0;
function invalidateForecastCache() {
  cachedForecast = null;
  cachedForecastAt = 0;
}

// 1. AI Peak-Hour Demand & Load Forecaster
async function getDemandForecast() {
  if (cachedForecast && Date.now() - cachedForecastAt < 60_000) {
    return cachedForecast;
  }

  const ai = getGeminiClient();
  const [stationDocs, bookingDocs, sessionDocs] = await Promise.all([
    Station.find({}).sort({ station_id: 1 }).lean(),
    Booking.find({}).lean(),
    Session.find({}).lean()
  ]);

  const bookingMap = new Map(bookingDocs.map((b) => [b.booking_id, b]));
  const hourlyCounts = Array.from({ length: 24 }, (_, h) => ({
    hour_label: `${String(h).padStart(2, '0')}:00`,
    actual_bookings: bookingDocs.filter((b) => new Date(b.slot_start).getHours() === h).length,
    is_peak_window: h >= 18 && h < 22
  }));

  const stationSummary = stationDocs.map((st) => {
    const stBookings = bookingDocs.filter((b) => b.station_id === st.station_id);
    const stSessions = sessionDocs.filter((s) => bookingMap.get(s.booking_id)?.station_id === st.station_id);
    const availablePoints = st.charging_points.filter((p) => p.status === 'Available').length;
    return {
      station_id: st.station_id,
      station_name: st.station_name,
      total_points: st.charging_points.length,
      available_points: availablePoints,
      active_bookings: stBookings.filter((b) => b.status === 'Booked').length,
      total_kwh: Number(stSessions.reduce((acc, x) => acc + x.units_kwh, 0).toFixed(2)),
      total_revenue: Number(stSessions.reduce((acc, x) => acc + x.total_cost, 0).toFixed(2))
    };
  });

  const response = await generateWithFallback(ai, {
    contents: `Analyze this live EV charging network telemetry from MongoDB and produce a 24-hour demand forecast and station congestion report.
Hourly booking counts: ${JSON.stringify(hourlyCounts)}
Station metrics: ${JSON.stringify(stationSummary)}
Peak surge tariff window is 18:00 to 22:00 (1.5x). Predict realistic predicted_load_pct (0-100) for all 24 hours (00:00 to 23:00), congestion_score (0-100) for each of the 6 stations, bestOffPeakWindow recommendation, and leastCrowdedStation recommendation.`,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          hourlySeries: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                hour_label: { type: Type.STRING },
                actual_bookings: { type: Type.NUMBER },
                predicted_load_pct: { type: Type.NUMBER },
                is_peak_window: { type: Type.BOOLEAN }
              },
              required: ['hour_label', 'actual_bookings', 'predicted_load_pct', 'is_peak_window']
            }
          },
          stationMetrics: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                station_id: { type: Type.NUMBER },
                station_name: { type: Type.STRING },
                total_kwh: { type: Type.NUMBER },
                total_revenue: { type: Type.NUMBER },
                congestion_score: { type: Type.NUMBER }
              },
              required: ['station_id', 'station_name', 'total_kwh', 'total_revenue', 'congestion_score']
            }
          },
          bestOffPeakWindow: { type: Type.STRING },
          leastCrowdedStation: { type: Type.STRING }
        },
        required: ['hourlySeries', 'stationMetrics', 'bestOffPeakWindow', 'leastCrowdedStation']
      }
    }
  });

  const parsed = safeParseJson(response.text);
  cachedForecast = parsed;
  cachedForecastAt = Date.now();
  return parsed;
}

// 2. Smart EV Charger Recommender & Dynamic Cost Optimizer
async function getSmartRecommendations(body = {}) {
  const ai = getGeminiClient();
  const { customer_id, plate_number, slot_start, target_kwh = 40 } = body;
  const parsedKwh = Math.max(5, Number(target_kwh) || 40);

  const [stationDocs, sessionDocs, customerDoc] = await Promise.all([
    Station.find({}).sort({ station_id: 1 }).lean(),
    Session.find({}).lean(),
    customer_id ? Customer.findOne({ customer_id: Number(customer_id) }).lean() : null
  ]);

  const vehicle =
    customerDoc?.vehicles?.find((v) => v.plate_number === String(plate_number || '').toUpperCase()) ||
    customerDoc?.vehicles?.[0] || { plate_number: 'EV', model: 'Standard EV', connector_type: 'CCS2' };

  const slotDate = slot_start ? new Date(slot_start) : new Date();
  const slotHour = Number.isNaN(slotDate.getTime()) ? 14 : slotDate.getHours();
  const isPeakSlot = slotHour >= 18 && slotHour < 22;

  const peakSessions = sessionDocs.filter((s) => s.is_peak_hour);
  const offPeakSessions = sessionDocs.filter((s) => !s.is_peak_hour);
  const peakVsOffPeakSplit = {
    peak_revenue: Number(peakSessions.reduce((a, x) => a + x.total_cost, 0).toFixed(2)),
    offpeak_revenue: Number(offPeakSessions.reduce((a, x) => a + x.total_cost, 0).toFixed(2)),
    peak_kwh: Number(peakSessions.reduce((a, x) => a + x.units_kwh, 0).toFixed(2)),
    offpeak_kwh: Number(offPeakSessions.reduce((a, x) => a + x.units_kwh, 0).toFixed(2))
  };

  const stationCostComparison = stationDocs.map((st) => ({
    station_id: st.station_id,
    station_name: st.station_name,
    offpeak_cost: Number((st.base_rate_per_kwh * parsedKwh).toFixed(2)),
    peak_cost: Number((st.base_rate_per_kwh * st.peak_multiplier * parsedKwh).toFixed(2))
  }));

  const response = await generateWithFallback(ai, {
    contents: `Rank the top 3 EV charging points for this driver and give a concise dynamic tariff savings tip in INR (₹).
Driver vehicle: ${JSON.stringify(vehicle)}
Requested slot hour (0-23): ${slotHour} (isPeakWindow 18:00-22:00: ${isPeakSlot})
Target energy: ${parsedKwh} kWh
Stations and embedded charging_points: ${JSON.stringify(stationDocs)}
Prefer Available points over Occupied, never recommend Maintenance points, prefer faster kW chargers (120kW > 60kW > 50kW > 22kW) and lower cost.`,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          rankedRecommendations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                station_id: { type: Type.NUMBER },
                station_name: { type: Type.STRING },
                point_no: { type: Type.NUMBER },
                power_kw: { type: Type.NUMBER },
                match_score: { type: Type.NUMBER },
                estimated_cost: { type: Type.NUMBER },
                reason_badge: { type: Type.STRING }
              },
              required: ['station_id', 'station_name', 'point_no', 'power_kw', 'match_score', 'estimated_cost', 'reason_badge']
            }
          },
          savingsTip: { type: Type.STRING }
        },
        required: ['rankedRecommendations', 'savingsTip']
      }
    }
  });

  const parsed = safeParseJson(response.text);
  return {
    rankedRecommendations: parsed.rankedRecommendations,
    savingsTip: parsed.savingsTip,
    stationCostComparison,
    peakVsOffPeakSplit
  };
}

// 3. Natural-Language "Ask VoltGrid" Data Copilot
async function runCopilotQuestion(rawQuestion) {
  const question = String(rawQuestion || '').trim();
  if (!question) {
    const err = new Error('Please enter a question for Ask VoltGrid.');
    err.status = 400;
    throw err;
  }

  const ai = getGeminiClient();
  const [customers, stations, bookings, sessions] = await Promise.all([
    Customer.find({}, { _id: 0 }).lean(),
    Station.find({}, { _id: 0 }).lean(),
    Booking.find({}, { _id: 0 }).lean(),
    Session.find({}, { _id: 0 }).lean()
  ]);

  const response = await generateWithFallback(ai, {
    contents: `You are "Ask VoltGrid", an AI Data Copilot for our MongoDB EV Charging Station database ("ev_simple_nosql").
Live MongoDB Collections:
- customers: ${JSON.stringify(customers)}
- stations: ${JSON.stringify(stations)}
- bookings: ${JSON.stringify(bookings)}
- sessions: ${JSON.stringify(sessions)}

User Question: "${question}"

Instructions:
1. Answer the user's question accurately in 2 clear sentences using INR (₹) for currency.
2. Provide a clean, valid single-line MongoDB Aggregation Pipeline string in "pipeline_preview" (e.g. db.stations.aggregate([...])) without invalid escape sequences.
3. Choose the best "chart_type" ("bar", "doughnut", or "line") and provide matching "labels" (array of strings), "dataset_label" (string), and "values" (array of numbers).`,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          answer: { type: Type.STRING },
          pipeline_preview: { type: Type.STRING },
          chart_type: { type: Type.STRING, enum: ['bar', 'doughnut', 'line'] },
          dataset_label: { type: Type.STRING },
          labels: { type: Type.ARRAY, items: { type: Type.STRING } },
          values: { type: Type.ARRAY, items: { type: Type.NUMBER } }
        },
        required: ['answer', 'pipeline_preview', 'chart_type', 'dataset_label', 'labels', 'values']
      }
    }
  });

  const parsed = safeParseJson(response.text);
  return {
    answer: parsed.answer,
    pipeline_preview: parsed.pipeline_preview,
    chart_type: parsed.chart_type,
    labels: parsed.labels,
    dataset_label: parsed.dataset_label,
    values: parsed.values,
    rows: []
  };
}

module.exports = {
  getDemandForecast,
  getSmartRecommendations,
  runCopilotQuestion,
  invalidateForecastCache
};