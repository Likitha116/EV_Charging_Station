require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const { GoogleGenAI, Type } = require('@google/genai');
const { MONGO_URI, Customer, Station, Booking, Session, seedDatabase } = require('./seed');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

const frontendPath = path.join(__dirname, '..', 'frontend');
app.use(express.static(frontendPath));

const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-4-hydrogen'];

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY is not set in backend/.env.');
    err.status = 500;
    throw err;
  }
  return new GoogleGenAI({ apiKey });
}

// Resilient Gemini helper with model fallback & retry on 503/429 spikes
async function generateWithFallback(ai, params) {
  let lastError = null;
  for (const model of GEMINI_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await ai.models.generateContent({ ...params, model });
      } catch (err) {
        lastError = err;
        const msg = String(err?.message || '');
        const isTransient = err?.status === 503 || err?.status === 429 || msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('high demand');
        if (!isTransient) throw err;
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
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

// ============================================================================
// 10 NoSQL MongoDB Queries & Aggregation Pipelines
// ============================================================================
const NOSQL_QUERIES = {
  1: {
    id: 1,
    title: 'Embedded Document Schema — CUSTOMER + VEHICLE',
    description: 'Fetches Customer documents with embedded Vehicle sub-documents (replaces relational weak-entity join).',
    sql: `db.customers.find({}, { _id: 0, customer_id: 1, name: 1, address: 1, vehicles: 1 }).sort({ customer_id: 1 })`,
    run: async () =>
      Customer.find({}, { _id: 0, customer_id: 1, name: 1, email: 1, address: 1, vehicles: 1 })
        .sort({ customer_id: 1 })
        .lean()
        .then((docs) =>
          docs.map((c) => ({
            customer_id: c.customer_id,
            name: c.name,
            city: c.address?.city,
            pincode: c.address?.pincode,
            embedded_vehicles: c.vehicles.map((v) => `${v.plate_number} (${v.model})`).join(', ')
          }))
        )
  },
  2: {
    id: 2,
    title: 'Embedded Array Projection — CHARGING_STATION + Points',
    description: 'Queries Charging Station documents with embedded charging_points array (weak entities embedded in parent).',
    sql: `db.stations.find({}, { _id: 0, station_id: 1, station_name: 1, base_rate_per_kwh: 1, charging_points: 1 })`,
    run: async () =>
      Station.find({}, { _id: 0, station_id: 1, station_name: 1, location: 1, base_rate_per_kwh: 1, charging_points: 1 })
        .sort({ station_id: 1 })
        .lean()
        .then((docs) =>
          docs.map((s) => ({
            station_id: s.station_id,
            station_name: s.station_name,
            base_rate: s.base_rate_per_kwh,
            embedded_points: s.charging_points.map((p) => `P${p.point_no}: ${p.power_kw}kW [${p.status}]`).join(' | ')
          }))
        )
  },
  3: {
    id: 3,
    title: 'Mongoose Pre-Save Hook — Dynamic Peak-Hour Billing',
    description: 'Displays sessions computed automatically by sessionSchema.pre("save") (1.5x between 18:00–22:00, else 1.0x).',
    sql: `db.sessions.find({}, { _id: 0, session_id: 1, booking_id: 1, units_kwh: 1, is_peak_hour: 1, total_cost: 1 }).sort({ session_id: -1 })`,
    run: async () =>
      Session.find({}, { _id: 0, session_id: 1, booking_id: 1, units_kwh: 1, is_peak_hour: 1, total_cost: 1 })
        .sort({ session_id: -1 })
        .lean()
        .then((docs) =>
          docs.map((s) => ({
            session_id: s.session_id,
            booking_id: s.booking_id,
            units_kwh: s.units_kwh,
            tariff_tier: s.is_peak_hour ? 'Peak (1.5x)' : 'Off-Peak (1.0x)',
            total_cost: s.total_cost
          }))
        )
  },
  4: {
    id: 4,
    title: '$lookup + $group — Station Revenue Summary',
    description: 'MongoDB Aggregation Pipeline joining stations, bookings, and sessions to compute total kWh and revenue.',
    sql: `db.stations.aggregate([
  { $lookup: { from: "bookings", localField: "station_id", foreignField: "station_id", as: "b" } },
  { $unwind: { path: "$b", preserveNullAndEmptyArrays: true } },
  { $lookup: { from: "sessions", localField: "b.booking_id", foreignField: "booking_id", as: "s" } },
  { $unwind: { path: "$s", preserveNullAndEmptyArrays: true } },
  { $group: { _id: "$station_name", total_sessions: { $sum: { $cond: [{ $ifNull: ["$s.session_id", false] }, 1, 0] } }, total_revenue: { $sum: "$s.total_cost" } } },
  { $sort: { total_revenue: -1 } }
])`,
    run: async () =>
      Station.aggregate([
        { $lookup: { from: 'bookings', localField: 'station_id', foreignField: 'station_id', as: 'b' } },
        { $unwind: { path: '$b', preserveNullAndEmptyArrays: true } },
        { $lookup: { from: 'sessions', localField: 'b.booking_id', foreignField: 'booking_id', as: 's' } },
        { $unwind: { path: '$s', preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: { station_id: '$station_id', station_name: '$station_name', base_rate: '$base_rate_per_kwh' },
            total_sessions: { $sum: { $cond: [{ $ifNull: ['$s.session_id', false] }, 1, 0] } },
            total_kwh: { $sum: { $ifNull: ['$s.units_kwh', 0] } },
            total_revenue: { $sum: { $ifNull: ['$s.total_cost', 0] } }
          }
        },
        {
          $project: {
            _id: 0,
            station_id: '$_id.station_id',
            station_name: '$_id.station_name',
            base_rate: '$_id.base_rate',
            total_sessions: 1,
            total_kwh: { $round: ['$total_kwh', 2] },
            total_revenue: { $round: ['$total_revenue', 2] }
          }
        },
        { $sort: { total_revenue: -1, station_id: 1 } }
      ])
  },
  5: {
    id: 5,
    title: '$group + $cond — Peak vs. Off-Peak Revenue Breakdown',
    description: 'Groups all sessions by is_peak_hour using $cond conditional expressions and calculates averages.',
    sql: `db.sessions.aggregate([
  { $group: {
      _id: "$is_peak_hour",
      session_count: { $sum: 1 },
      total_kwh: { $sum: "$units_kwh" },
      total_revenue: { $sum: "$total_cost" },
      avg_bill: { $avg: "$total_cost" }
  } }
])`,
    run: async () =>
      Session.aggregate([
        {
          $group: {
            _id: '$is_peak_hour',
            session_count: { $sum: 1 },
            total_kwh: { $sum: '$units_kwh' },
            total_revenue: { $sum: '$total_cost' },
            avg_bill: { $avg: '$total_cost' }
          }
        },
        {
          $project: {
            _id: 0,
            pricing_window: { $cond: ['$_id', 'Peak Window (18:00 - 22:00)', 'Off-Peak Window'] },
            session_count: 1,
            total_kwh: { $round: ['$total_kwh', 2] },
            total_revenue: { $round: ['$total_revenue', 2] },
            avg_bill: { $round: ['$avg_bill', 2] }
          }
        }
      ])
  },
  6: {
    id: 6,
    title: 'Multi-Collection $lookup — Complete Session Receipts',
    description: 'Joins sessions -> bookings -> customers -> stations via $lookup stages to build full receipts.',
    sql: `db.sessions.aggregate([
  { $lookup: { from: "bookings", localField: "booking_id", foreignField: "booking_id", as: "booking" } },
  { $unwind: "$booking" },
  { $lookup: { from: "customers", localField: "booking.customer_id", foreignField: "customer_id", as: "customer" } },
  { $unwind: "$customer" },
  { $lookup: { from: "stations", localField: "booking.station_id", foreignField: "station_id", as: "station" } },
  { $unwind: "$station" },
  { $sort: { session_id: -1 } }
])`,
    run: async () =>
      Session.aggregate([
        { $lookup: { from: 'bookings', localField: 'booking_id', foreignField: 'booking_id', as: 'booking' } },
        { $unwind: '$booking' },
        { $lookup: { from: 'customers', localField: 'booking.customer_id', foreignField: 'customer_id', as: 'customer' } },
        { $unwind: '$customer' },
        { $lookup: { from: 'stations', localField: 'booking.station_id', foreignField: 'station_id', as: 'station' } },
        { $unwind: '$station' },
        {
          $project: {
            _id: 0,
            session_id: 1,
            customer_name: '$customer.name',
            plate_number: '$booking.plate_number',
            station_name: '$station.station_name',
            units_kwh: 1,
            tariff_tier: { $cond: ['$is_peak_hour', 'Peak (1.5x)', 'Off-Peak (1.0x)'] },
            total_cost: 1
          }
        },
        { $sort: { session_id: -1 } }
      ])
  },
  7: {
    id: 7,
    title: 'Post-Group $match (HAVING) — High-Revenue Stations (> ₹500)',
    description: 'Filters aggregated station revenue strictly above ₹500 using a $match stage after $group.',
    sql: `db.stations.aggregate([
  { $lookup: { from: "bookings", localField: "station_id", foreignField: "station_id", as: "b" } },
  { $unwind: "$b" },
  { $lookup: { from: "sessions", localField: "b.booking_id", foreignField: "booking_id", as: "s" } },
  { $unwind: "$s" },
  { $group: { _id: "$station_name", total_revenue: { $sum: "$s.total_cost" }, sessions: { $sum: 1 } } },
  { $match: { total_revenue: { $gt: 500 } } }
])`,
    run: async () =>
      Station.aggregate([
        { $lookup: { from: 'bookings', localField: 'station_id', foreignField: 'station_id', as: 'b' } },
        { $unwind: '$b' },
        { $lookup: { from: 'sessions', localField: 'b.booking_id', foreignField: 'booking_id', as: 's' } },
        { $unwind: '$s' },
        {
          $group: {
            _id: { station_id: '$station_id', station_name: '$station_name', location: '$location' },
            completed_sessions: { $sum: 1 },
            total_kwh: { $sum: '$s.units_kwh' },
            total_revenue: { $sum: '$s.total_cost' }
          }
        },
        { $match: { total_revenue: { $gt: 500 } } },
        {
          $project: {
            _id: 0,
            station_id: '$_id.station_id',
            station_name: '$_id.station_name',
            completed_sessions: 1,
            total_kwh: { $round: ['$total_kwh', 2] },
            total_revenue: { $round: ['$total_revenue', 2] }
          }
        },
        { $sort: { total_revenue: -1 } }
      ])
  },
  8: {
    id: 8,
    title: '$setWindowFields / Sub-Pipeline — Above-Average kWh Sessions',
    description: 'Computes global average kWh and filters sessions consuming more energy than average.',
    sql: `db.sessions.aggregate([
  { $group: { _id: null, avg_kwh: { $avg: "$units_kwh" }, docs: { $push: "$$ROOT" } } },
  { $unwind: "$docs" },
  { $match: { $expr: { $gt: ["$docs.units_kwh", "$avg_kwh"] } } }
])`,
    run: async () =>
      Session.aggregate([
        { $group: { _id: null, avg_kwh: { $avg: '$units_kwh' }, docs: { $push: '$$ROOT' } } },
        { $unwind: '$docs' },
        { $match: { $expr: { $gt: ['$docs.units_kwh', '$avg_kwh'] } } },
        {
          $project: {
            _id: 0,
            session_id: '$docs.session_id',
            booking_id: '$docs.booking_id',
            units_kwh: '$docs.units_kwh',
            network_avg_kwh: { $round: ['$avg_kwh', 2] },
            total_cost: '$docs.total_cost'
          }
        },
        { $sort: { units_kwh: -1 } }
      ])
  },
  9: {
    id: 9,
    title: '$unwind Embedded Points — Charger Utilization Report',
    description: 'Unwinds embedded charging_points inside stations and left-joins bookings & sessions.',
    sql: `db.stations.aggregate([
  { $unwind: "$charging_points" },
  { $lookup: { from: "bookings", let: { sid: "$station_id", pno: "$charging_points.point_no" },
      pipeline: [{ $match: { $expr: { $and: [{ $eq: ["$station_id", "$$sid"] }, { $eq: ["$point_no", "$$pno"] }] } } }], as: "b" } }
])`,
    run: async () =>
      Station.aggregate([
        { $unwind: '$charging_points' },
        {
          $lookup: {
            from: 'bookings',
            let: { sid: '$station_id', pno: '$charging_points.point_no' },
            pipeline: [
              { $match: { $expr: { $and: [{ $eq: ['$station_id', '$$sid'] }, { $eq: ['$point_no', '$$pno'] }] } } },
              { $lookup: { from: 'sessions', localField: 'booking_id', foreignField: 'booking_id', as: 's' } },
              { $unwind: { path: '$s', preserveNullAndEmptyArrays: true } }
            ],
            as: 'b'
          }
        },
        {
          $project: {
            _id: 0,
            station_name: 1,
            point_no: '$charging_points.point_no',
            power_kw: '$charging_points.power_kw',
            status: '$charging_points.status',
            total_kwh_dispensed: {
              $reduce: {
                input: '$b',
                initialValue: 0,
                in: { $add: ['$$value', { $ifNull: ['$$this.s.units_kwh', 0] }] }
              }
            }
          }
        },
        { $sort: { station_name: 1, point_no: 1 } }
      ])
  },
  10: {
    id: 10,
    title: 'Anti-Join ($lookup + $match empty) — Unbooked Vehicles',
    description: 'Unwinds embedded vehicles in customers and finds vehicles with an empty bookings array.',
    sql: `db.customers.aggregate([
  { $unwind: "$vehicles" },
  { $lookup: { from: "bookings", localField: "vehicles.plate_number", foreignField: "plate_number", as: "bookings" } },
  { $match: { bookings: { $size: 0 } } }
])`,
    run: async () =>
      Customer.aggregate([
        { $unwind: '$vehicles' },
        { $lookup: { from: 'bookings', localField: 'vehicles.plate_number', foreignField: 'plate_number', as: 'bookings' } },
        { $match: { bookings: { $size: 0 } } },
        {
          $project: {
            _id: 0,
            customer_id: 1,
            owner_name: '$name',
            plate_number: '$vehicles.plate_number',
            model: '$vehicles.model',
            connector_type: '$vehicles.connector_type'
          }
        }
      ])
  }
};

// ============================================================================
// Standard REST API Routes
// ============================================================================

app.get('/api/health', async (req, res) => {
  res.json({ ok: mongoose.connection.readyState === 1, database: 'ev_simple_nosql (MongoDB)' });
});

app.get('/api/dashboard', async (req, res) => {
  try {
    const [stationDocs, customerDocs, bookingDocs, sessionDocs] = await Promise.all([
      Station.find({}).sort({ station_id: 1 }).lean(),
      Customer.find({}).sort({ customer_id: 1 }).lean(),
      Booking.find({}).sort({ slot_start: 1, booking_id: 1 }).lean(),
      Session.find({}).sort({ session_id: -1 }).lean()
    ]);

    const stationMap = new Map(stationDocs.map((s) => [s.station_id, s]));
    const customerMap = new Map(customerDocs.map((c) => [c.customer_id, c]));
    const bookingMap = new Map(bookingDocs.map((b) => [b.booking_id, b]));

    const stations = stationDocs.map((st) => {
      const stSessions = sessionDocs.filter((sess) => bookingMap.get(sess.booking_id)?.station_id === st.station_id);
      return {
        station_id: st.station_id,
        station_name: st.station_name,
        location: st.location,
        base_rate_per_kwh: st.base_rate_per_kwh,
        peak_multiplier: st.peak_multiplier,
        total_sessions: stSessions.length,
        total_units_kwh: Number(stSessions.reduce((acc, x) => acc + x.units_kwh, 0).toFixed(2)),
        total_revenue: Number(stSessions.reduce((acc, x) => acc + x.total_cost, 0).toFixed(2))
      };
    });

    const chargingPoints = [];
    for (const st of stationDocs) {
      for (const cp of st.charging_points) {
        chargingPoints.push({
          station_id: st.station_id,
          station_name: st.station_name,
          location: st.location,
          base_rate_per_kwh: st.base_rate_per_kwh,
          peak_multiplier: st.peak_multiplier,
          point_no: cp.point_no,
          power_kw: cp.power_kw,
          status: cp.status
        });
      }
    }

    const activeBookings = bookingDocs
      .filter((b) => b.status === 'Booked')
      .map((b) => {
        const cust = customerMap.get(b.customer_id);
        const veh = cust?.vehicles.find((v) => v.plate_number === b.plate_number);
        const st = stationMap.get(b.station_id);
        const cp = st?.charging_points.find((p) => p.point_no === b.point_no);
        const hour = new Date(b.slot_start).getHours();
        return {
          booking_id: b.booking_id,
          customer_id: b.customer_id,
          customer_name: cust?.name || 'Customer',
          plate_number: b.plate_number,
          vehicle_model: veh?.model || 'EV',
          connector_type: veh?.connector_type || 'CCS2',
          station_id: b.station_id,
          station_name: st?.station_name || 'Station',
          base_rate_per_kwh: st?.base_rate_per_kwh || 14,
          peak_multiplier: st?.peak_multiplier || 1.5,
          point_no: b.point_no,
          power_kw: cp?.power_kw || 60,
          slot_start: b.slot_start,
          status: b.status,
          is_peak_slot: hour >= 18 && hour < 22 ? 1 : 0
        };
      });

    const completedSessions = sessionDocs.map((s) => {
      const b = bookingMap.get(s.booking_id);
      const cust = customerMap.get(b?.customer_id);
      const veh = cust?.vehicles.find((v) => v.plate_number === b?.plate_number);
      const st = stationMap.get(b?.station_id);
      return {
        session_id: s.session_id,
        booking_id: s.booking_id,
        customer_name: cust?.name || 'Customer',
        plate_number: b?.plate_number || '',
        vehicle_model: veh?.model || 'EV',
        station_id: b?.station_id,
        station_name: st?.station_name || 'Station',
        base_rate_per_kwh: st?.base_rate_per_kwh || 14,
        peak_multiplier: st?.peak_multiplier || 1.5,
        point_no: b?.point_no,
        slot_start: b?.slot_start,
        units_kwh: s.units_kwh,
        is_peak_hour: s.is_peak_hour,
        total_cost: s.total_cost
      };
    });

    const customers = customerDocs.map((c) => ({
      customer_id: c.customer_id,
      name: c.name,
      email: c.email,
      phone: c.phone,
      city: c.address?.city || 'Bengaluru',
      pincode: c.address?.pincode || '560001'
    }));

    const vehicles = [];
    for (const c of customerDocs) {
      for (const v of c.vehicles) {
        const vSessions = completedSessions.filter((s) => s.plate_number === v.plate_number);
        vehicles.push({
          customer_id: c.customer_id,
          customer_name: c.name,
          city: c.address?.city || 'Bengaluru',
          pincode: c.address?.pincode || '560001',
          plate_number: v.plate_number,
          model: v.model,
          connector_type: v.connector_type,
          completed_sessions: vSessions.length,
          total_spend: Number(vSessions.reduce((acc, x) => acc + x.total_cost, 0).toFixed(2))
        });
      }
    }

    const hourCounts = new Map();
    for (const b of bookingDocs) {
      const hr = new Date(b.slot_start).getHours();
      hourCounts.set(hr, (hourCounts.get(hr) || 0) + 1);
    }
    const hourlyDemand = Array.from(hourCounts.entries())
      .map(([hour_of_day, bookings]) => ({ hour_of_day, bookings }))
      .sort((a, b) => a.hour_of_day - b.hour_of_day);

    res.json({ stations, chargingPoints, activeBookings, completedSessions, customers, vehicles, hourlyDemand });
  } catch (err) {
    console.error('GET /api/dashboard error:', err);
    res.status(500).json({ error: 'MongoDB query failed: ' + err.message });
  }
});

app.get('/api/customers', async (req, res) => {
  try {
    const customers = await Customer.find({}, { _id: 0 }).sort({ customer_id: 1 }).lean();
    res.json({ customers });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load customers.' });
  }
});

app.get('/api/bookings', async (req, res) => {
  try {
    const bookings = await Booking.find({}, { _id: 0 }).sort({ slot_start: 1, booking_id: 1 }).lean();
    res.json({ bookings });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load bookings.' });
  }
});

app.get('/api/sessions', async (req, res) => {
  try {
    const sessions = await Session.find({}, { _id: 0 }).sort({ session_id: -1 }).lean();
    res.json({ sessions });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load sessions.' });
  }
});

app.post('/api/customers', async (req, res) => {
  const { name, email, phone, city, pincode, plate_number, model, connector_type } = req.body;
  if (!name || !phone || !plate_number || !model) {
    return res.status(400).json({ error: 'Please provide Name, Phone, Vehicle Plate Number, and Vehicle Model.' });
  }

  try {
    const lastCust = await Customer.findOne({}).sort({ customer_id: -1 }).lean();
    const nextId = (lastCust?.customer_id || 0) + 1;
    const cleanPlate = plate_number.trim().toUpperCase();

    await Customer.create({
      customer_id: nextId,
      name: name.trim(),
      email: (email || `${name.trim().toLowerCase().replace(/\s+/g, '.')}@example.com`).trim(),
      phone: phone.trim(),
      address: { city: (city || 'Bengaluru').trim(), pincode: (pincode || '560001').trim() },
      vehicles: [{ plate_number: cleanPlate, model: model.trim(), connector_type: connector_type || 'CCS2' }]
    });

    invalidateForecastCache();

    res.status(201).json({
      message: `Registered ${name.trim()} (${cleanPlate})`,
      customer_id: nextId,
      plate_number: cleanPlate
    });
  } catch (err) {
    res.status(500).json({ error: 'Registration failed: ' + err.message });
  }
});

app.post('/api/bookings', async (req, res) => {
  const { customer_id, plate_number, station_id, point_no, slot_start } = req.body;
  if (!customer_id || !plate_number || !station_id || !point_no || !slot_start) {
    return res.status(400).json({ error: 'Missing required booking fields.' });
  }

  try {
    const station = await Station.findOne({ station_id: Number(station_id) }).lean();
    if (!station) return res.status(404).json({ error: 'Selected station does not exist.' });

    const point = station.charging_points.find((p) => p.point_no === Number(point_no));
    if (!point) return res.status(404).json({ error: 'Selected charging point does not exist.' });
    if (point.status === 'Maintenance') {
      return res.status(400).json({ error: 'This charging point is under Maintenance.' });
    }

    const lastBooking = await Booking.findOne({}).sort({ booking_id: -1 }).lean();
    const nextBookingId = (lastBooking?.booking_id || 0) + 1;

    const created = await Booking.create({
      booking_id: nextBookingId,
      customer_id: Number(customer_id),
      plate_number: plate_number.trim().toUpperCase(),
      station_id: Number(station_id),
      point_no: Number(point_no),
      slot_start: new Date(slot_start),
      status: 'Booked'
    });

    invalidateForecastCache();

    res.status(201).json({ message: 'Booking created successfully', booking: created });
  } catch (err) {
    res.status(500).json({ error: 'Failed to create booking: ' + err.message });
  }
});

app.post('/api/sessions', async (req, res) => {
  const { booking_id, units_kwh } = req.body;
  const parsedUnits = Number(units_kwh);

  if (!booking_id || !Number.isFinite(parsedUnits) || parsedUnits <= 0) {
    return res.status(400).json({ error: 'Please provide a valid booking_id and positive units_kwh.' });
  }

  try {
    const booking = await Booking.findOne({ booking_id: Number(booking_id) }).lean();
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.status === 'Completed') return res.status(400).json({ error: 'Booking already completed.' });

    const lastSession = await Session.findOne({}).sort({ session_id: -1 }).lean();
    const nextSessionId = (lastSession?.session_id || 0) + 1;

    const createdSession = await Session.create({
      session_id: nextSessionId,
      booking_id: Number(booking_id),
      units_kwh: parsedUnits
    });

    const [cust, st] = await Promise.all([
      Customer.findOne({ customer_id: booking.customer_id }).lean(),
      Station.findOne({ station_id: booking.station_id }).lean()
    ]);

    invalidateForecastCache();

    res.status(201).json({
      message: 'Session completed and dynamic bill calculated via Mongoose pre-save middleware.',
      session: {
        session_id: createdSession.session_id,
        booking_id: createdSession.booking_id,
        units_kwh: createdSession.units_kwh,
        is_peak_hour: createdSession.is_peak_hour,
        total_cost: createdSession.total_cost,
        slot_start: booking.slot_start,
        plate_number: booking.plate_number,
        point_no: booking.point_no,
        customer_name: cust?.name || 'Customer',
        station_name: st?.station_name || 'Station',
        base_rate_per_kwh: st?.base_rate_per_kwh || 14,
        peak_multiplier: st?.peak_multiplier || 1.5
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to complete session: ' + err.message });
  }
});

app.get('/api/queries/:id', async (req, res) => {
  const id = Number(req.params.id);
  const queryObj = NOSQL_QUERIES[id];
  if (!queryObj) return res.status(404).json({ error: 'Query ID must be between 1 and 10.' });

  try {
    const rows = await queryObj.run();
    res.json({
      id: queryObj.id,
      title: queryObj.title,
      description: queryObj.description,
      sql: queryObj.sql,
      rows
    });
  } catch (err) {
    res.status(500).json({ error: 'MongoDB query failed: ' + err.message });
  }
});

// ============================================================================
// AI Intelligence Suite Endpoints (Gemini + MongoDB)
// ============================================================================

// 1. AI Peak-Hour Demand & Load Forecaster
app.get('/api/ai/forecast', async (req, res) => {
  try {
    if (cachedForecast && Date.now() - cachedForecastAt < 60_000) {
      return res.json(cachedForecast);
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
    res.json(parsed);
  } catch (err) {
    console.error('GET /api/ai/forecast error:', err.message);
    res.status(err.status || 500).json({ error: err.message || 'Unable to generate AI demand forecast.' });
  }
});

// 2. Smart EV Charger Recommender & Dynamic Cost Optimizer
app.post('/api/ai/recommend', async (req, res) => {
  try {
    const ai = getGeminiClient();
    const { customer_id, plate_number, slot_start, target_kwh = 40 } = req.body || {};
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
    res.json({
      rankedRecommendations: parsed.rankedRecommendations,
      savingsTip: parsed.savingsTip,
      stationCostComparison,
      peakVsOffPeakSplit
    });
  } catch (err) {
    console.error('POST /api/ai/recommend error:', err.message);
    res.status(err.status || 500).json({ error: err.message || 'Unable to compute charger recommendations.' });
  }
});

// 3. Natural-Language "Ask VoltGrid" Data Copilot (Text-to-MongoDB)
app.post('/api/ai/copilot', async (req, res) => {
  try {
    const question = String(req.body?.question || '').trim();
    if (!question) {
      return res.status(400).json({ error: 'Please enter a question for Ask VoltGrid.' });
    }

    const ai = getGeminiClient();

    // Fetch live collections summary so Gemini answers accurately and builds clean chart data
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
2. Provide the equivalent MongoDB Aggregation Pipeline string in "pipeline_preview" (e.g. db.stations.aggregate([...])).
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
    res.json({
      answer: parsed.answer,
      pipeline_preview: parsed.pipeline_preview,
      chart_type: parsed.chart_type,
      labels: parsed.labels,
      dataset_label: parsed.dataset_label,
      values: parsed.values,
      rows: []
    });
  } catch (err) {
    console.error('POST /api/ai/copilot error:', err.message);
    res.status(err.status || 500).json({ error: err.message || 'Unable to process copilot question.' });
  }
});

app.get('*', (req, res) => {
  res.sendFile(path.join(frontendPath, 'index.html'));
});

mongoose
  .connect(MONGO_URI)
  .then(async () => {
    console.log(`Connected to MongoDB at ${MONGO_URI}`);
    await seedDatabase(false);
    app.listen(PORT, () => {
      console.log(`VoltGrid / EV OS (MongoDB NoSQL) running at http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('MongoDB connection failed:', err.message);
    process.exit(1);
  });