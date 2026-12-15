const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// ============================================================================
// MySQL Database Configuration
// Update `password` below (or set DB_PASSWORD env var) to match your MySQL setup
// ============================================================================
const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || 'root', // <-- Change to your MySQL password (e.g. '' or 'your_password')
  database: process.env.DB_NAME || 'ev_simple_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  decimalNumbers: true
};

const pool = mysql.createPool(dbConfig);

app.use(cors());
app.use(express.json());

// Serve static frontend files from ../frontend
const frontendPath = path.join(__dirname, '..', 'frontend');
app.use(express.static(frontendPath));

// ============================================================================
// 10 Viva SQL Queries Registry (Matches database.sql)
// ============================================================================
const VIVA_QUERIES = {
  1: {
    id: 1,
    title: '4-Table INNER JOIN — Session Receipts',
    description: 'Session receipt combining CHARGING_SESSION, BOOKING, CUSTOMER, VEHICLE, and CHARGING_STATION with peak tariff flag.',
    sql: `SELECT
    s.session_id,
    c.name AS customer_name,
    v.plate_number,
    v.model AS vehicle_model,
    cs.station_name,
    b.slot_start,
    s.units_kwh,
    CASE WHEN s.is_peak_hour THEN 'Peak (1.5x)' ELSE 'Off-Peak (1.0x)' END AS tariff_tier,
    s.total_cost
FROM CHARGING_SESSION s
INNER JOIN BOOKING b ON s.booking_id = b.booking_id
INNER JOIN CUSTOMER c ON b.customer_id = c.customer_id
INNER JOIN VEHICLE v ON b.customer_id = v.customer_id AND b.plate_number = v.plate_number
INNER JOIN CHARGING_STATION cs ON b.station_id = cs.station_id
ORDER BY s.session_id DESC;`
  },
  2: {
    id: 2,
    title: 'GROUP BY + HAVING — High-Revenue Stations (> ₹500)',
    description: 'Aggregates completed sessions and filters stations generating total revenue strictly above ₹500.',
    sql: `SELECT
    cs.station_id,
    cs.station_name,
    cs.location,
    COUNT(s.session_id) AS completed_sessions,
    ROUND(SUM(s.units_kwh), 2) AS total_kwh,
    ROUND(SUM(s.total_cost), 2) AS total_revenue
FROM CHARGING_STATION cs
INNER JOIN BOOKING b ON cs.station_id = b.station_id
INNER JOIN CHARGING_SESSION s ON b.booking_id = s.booking_id
GROUP BY cs.station_id, cs.station_name, cs.location
HAVING SUM(s.total_cost) > 500
ORDER BY total_revenue DESC;`
  },
  3: {
    id: 3,
    title: 'Scalar Subquery — Above-Average Energy Sessions',
    description: 'Finds charging sessions that dispensed more kWh than the network-wide average session consumption.',
    sql: `SELECT
    s.session_id,
    s.booking_id,
    cs.station_name,
    s.units_kwh,
    s.is_peak_hour,
    s.total_cost
FROM CHARGING_SESSION s
INNER JOIN BOOKING b ON s.booking_id = b.booking_id
INNER JOIN CHARGING_STATION cs ON b.station_id = cs.station_id
WHERE s.units_kwh > (
    SELECT AVG(units_kwh) FROM CHARGING_SESSION
)
ORDER BY s.units_kwh DESC;`
  },
  4: {
    id: 4,
    title: 'Anti-Join / NOT IN — Vehicles With Zero Bookings',
    description: 'Identifies registered customer vehicles (weak entity) that have not made any slot booking yet.',
    sql: `SELECT
    v.customer_id,
    c.name AS owner_name,
    v.plate_number,
    v.model,
    v.connector_type
FROM VEHICLE v
INNER JOIN CUSTOMER c ON v.customer_id = c.customer_id
WHERE (v.customer_id, v.plate_number) NOT IN (
    SELECT customer_id, plate_number FROM BOOKING
);`
  },
  5: {
    id: 5,
    title: 'Aggregate & CASE WHEN — Peak vs. Off-Peak Breakdown',
    description: 'Compares session count, energy delivered, total revenue, and average bill across Peak (6 PM–10 PM) and Off-Peak windows.',
    sql: `SELECT
    CASE
        WHEN is_peak_hour = TRUE THEN 'Peak Window (18:00 - 22:00)'
        ELSE 'Off-Peak Window'
    END AS pricing_window,
    COUNT(session_id) AS session_count,
    ROUND(SUM(units_kwh), 2) AS total_kwh,
    ROUND(SUM(total_cost), 2) AS total_revenue,
    ROUND(AVG(total_cost), 2) AS avg_bill
FROM CHARGING_SESSION
GROUP BY is_peak_hour;`
  },
  6: {
    id: 6,
    title: 'LEFT JOIN + COALESCE — All Chargers Including Unused',
    description: 'Lists every charging point across all stations and total kWh dispensed, defaulting unused chargers to 0.00.',
    sql: `SELECT
    cs.station_name,
    cp.point_no,
    cp.power_kw,
    cp.status,
    COUNT(s.session_id) AS session_count,
    COALESCE(SUM(s.units_kwh), 0.00) AS total_kwh_dispensed
FROM CHARGING_POINT cp
INNER JOIN CHARGING_STATION cs ON cp.station_id = cs.station_id
LEFT JOIN BOOKING b ON cp.station_id = b.station_id AND cp.point_no = b.point_no
LEFT JOIN CHARGING_SESSION s ON b.booking_id = s.booking_id
GROUP BY cs.station_name, cp.station_id, cp.point_no, cp.power_kw, cp.status
ORDER BY cp.station_id, cp.point_no;`
  },
  7: {
    id: 7,
    title: 'SQL View — vw_station_summary Ranked by Revenue',
    description: 'Queries the pre-defined vw_station_summary database view sorted by total revenue descending.',
    sql: `SELECT *
FROM vw_station_summary
ORDER BY total_revenue DESC;`
  },
  8: {
    id: 8,
    title: 'Weak Entity Composite Key Lookup — Station #1 Chargers',
    description: 'Retrieves all weak-entity CHARGING_POINT records belonging to Station 1 (Indiranagar Hub) using its composite key.',
    sql: `SELECT
    cs.station_id,
    cs.station_name,
    cp.point_no,
    cp.power_kw,
    cp.status
FROM CHARGING_POINT cp
INNER JOIN CHARGING_STATION cs ON cp.station_id = cs.station_id
WHERE cp.station_id = 1
ORDER BY cp.point_no;`
  },
  9: {
    id: 9,
    title: 'Date/Hour Extraction — Demand Distribution by Hour',
    description: 'Uses HOUR(slot_start) to analyze slot demand across hours of the day and classify peak vs. off-peak hours.',
    sql: `SELECT
    HOUR(slot_start) AS hour_of_day,
    CASE
        WHEN HOUR(slot_start) >= 18 AND HOUR(slot_start) < 22 THEN 'Peak (1.5x)'
        ELSE 'Off-Peak (1.0x)'
    END AS tariff_window,
    COUNT(booking_id) AS booking_count
FROM BOOKING
GROUP BY HOUR(slot_start), tariff_window
ORDER BY hour_of_day ASC;`
  },
  10: {
    id: 10,
    title: 'Correlated Subquery — Peak-Hour Customers',
    description: 'Uses EXISTS with a correlated subquery to find customers who have booked at least one peak-hour slot (18:00–21:59).',
    sql: `SELECT
    c.customer_id,
    c.name,
    c.email,
    c.city
FROM CUSTOMER c
WHERE EXISTS (
    SELECT 1
    FROM BOOKING b
    WHERE b.customer_id = c.customer_id
      AND HOUR(b.slot_start) >= 18
      AND HOUR(b.slot_start) < 22
);`
  }
};

// ============================================================================
// API Routes
// ============================================================================

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, database: dbConfig.database });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/dashboard -> Returns all data required for the Bento-grid UI
app.get('/api/dashboard', async (req, res) => {
  try {
    let [stations] = await pool.query(
      'SELECT * FROM vw_station_summary ORDER BY station_id ASC'
    );

    if (stations.length <= 3) {
      await pool.query(`
        INSERT IGNORE INTO CHARGING_STATION (station_id, station_name, location, base_rate_per_kwh, peak_multiplier) VALUES
        (4, 'MG Road SuperCharge', 'MG Road, Bengaluru', 15.00, 1.50),
        (5, 'Electronic City Hub', 'Hosur Road, Electronic City', 13.00, 1.50),
        (6, 'Hebbal Express Grid', 'Bellary Road, Hebbal', 14.50, 1.50)
      `);
      await pool.query(`
        INSERT IGNORE INTO CHARGING_POINT (station_id, point_no, power_kw, status) VALUES
        (4, 1, 120, 'Available'),
        (4, 2, 60, 'Available'),
        (5, 1, 60, 'Available'),
        (5, 2, 22, 'Occupied'),
        (6, 1, 120, 'Available'),
        (6, 2, 60, 'Available')
      `);
      [stations] = await pool.query(
        'SELECT * FROM vw_station_summary ORDER BY station_id ASC'
      );
    }

    const [chargingPoints] = await pool.query(`
      SELECT
        cp.station_id,
        cs.station_name,
        cs.location,
        cs.base_rate_per_kwh,
        cs.peak_multiplier,
        cp.point_no,
        cp.power_kw,
        cp.status
      FROM CHARGING_POINT cp
      INNER JOIN CHARGING_STATION cs ON cp.station_id = cs.station_id
      ORDER BY cp.station_id ASC, cp.point_no ASC
    `);

    let [activeBookings] = await pool.query(`
      SELECT
        b.booking_id,
        b.customer_id,
        c.name AS customer_name,
        b.plate_number,
        v.model AS vehicle_model,
        v.connector_type,
        b.station_id,
        cs.station_name,
        cs.base_rate_per_kwh,
        cs.peak_multiplier,
        b.point_no,
        cp.power_kw,
        b.slot_start,
        b.status,
        (HOUR(b.slot_start) >= 18 AND HOUR(b.slot_start) < 22) AS is_peak_slot
      FROM BOOKING b
      INNER JOIN CUSTOMER c ON b.customer_id = c.customer_id
      INNER JOIN VEHICLE v ON b.customer_id = v.customer_id AND b.plate_number = v.plate_number
      INNER JOIN CHARGING_STATION cs ON b.station_id = cs.station_id
      INNER JOIN CHARGING_POINT cp ON b.station_id = cp.station_id AND b.point_no = cp.point_no
      WHERE b.status = 'Booked'
      ORDER BY b.slot_start ASC, b.booking_id ASC
    `);

    if (activeBookings.length === 0) {
      await pool.query(`
        INSERT INTO BOOKING (customer_id, plate_number, station_id, point_no, slot_start, status) VALUES
        (1, 'KA-01-EV-4021', 2, 1, CONCAT(CURDATE(), ' 19:30:00'), 'Booked'),
        (2, 'KA-03-EV-8812', 2, 2, CONCAT(CURDATE(), ' 10:30:00'), 'Booked'),
        (4, 'KA-02-EV-7733', 1, 1, CONCAT(CURDATE(), ' 20:00:00'), 'Booked')
      `);
      [activeBookings] = await pool.query(`
        SELECT
          b.booking_id,
          b.customer_id,
          c.name AS customer_name,
          b.plate_number,
          v.model AS vehicle_model,
          v.connector_type,
          b.station_id,
          cs.station_name,
          cs.base_rate_per_kwh,
          cs.peak_multiplier,
          b.point_no,
          cp.power_kw,
          b.slot_start,
          b.status,
          (HOUR(b.slot_start) >= 18 AND HOUR(b.slot_start) < 22) AS is_peak_slot
        FROM BOOKING b
        INNER JOIN CUSTOMER c ON b.customer_id = c.customer_id
        INNER JOIN VEHICLE v ON b.customer_id = v.customer_id AND b.plate_number = v.plate_number
        INNER JOIN CHARGING_STATION cs ON b.station_id = cs.station_id
        INNER JOIN CHARGING_POINT cp ON b.station_id = cp.station_id AND b.point_no = cp.point_no
        WHERE b.status = 'Booked'
        ORDER BY b.slot_start ASC, b.booking_id ASC
      `);
    }

    const [completedSessions] = await pool.query(`
      SELECT
        s.session_id,
        s.booking_id,
        c.name AS customer_name,
        b.plate_number,
        v.model AS vehicle_model,
        cs.station_id,
        cs.station_name,
        cs.base_rate_per_kwh,
        cs.peak_multiplier,
        b.point_no,
        b.slot_start,
        s.units_kwh,
        s.is_peak_hour,
        s.total_cost
      FROM CHARGING_SESSION s
      INNER JOIN BOOKING b ON s.booking_id = b.booking_id
      INNER JOIN CUSTOMER c ON b.customer_id = c.customer_id
      INNER JOIN VEHICLE v ON b.customer_id = v.customer_id AND b.plate_number = v.plate_number
      INNER JOIN CHARGING_STATION cs ON b.station_id = cs.station_id
      ORDER BY s.session_id DESC
    `);

    let [customers] = await pool.query(
      'SELECT customer_id, name, email, phone, city, pincode FROM CUSTOMER ORDER BY customer_id ASC'
    );

    if (customers.length === 0) {
      await pool.query(`
        INSERT IGNORE INTO CUSTOMER (customer_id, name, email, phone, city, pincode) VALUES
        (1, 'Aarav Mehta', 'aarav.mehta@example.com', '9845011223', 'Bengaluru', '560038'),
        (2, 'Diya Sharma', 'diya.sharma@example.com', '9880223344', 'Bengaluru', '560034'),
        (3, 'Rohan Nair', 'rohan.nair@example.com', '9900112255', 'Bengaluru', '560066'),
        (4, 'Sneha Iyer', 'sneha.iyer@example.com', '9741556677', 'Bengaluru', '560001')
      `);
      await pool.query(`
        INSERT IGNORE INTO VEHICLE (customer_id, plate_number, model, connector_type) VALUES
        (1, 'KA-01-EV-4021', 'Tata Nexon EV Max', 'CCS2'),
        (2, 'KA-03-EV-8812', 'MG ZS EV', 'CCS2'),
        (3, 'KA-05-EV-1940', 'Hyundai Kona Electric', 'Type2'),
        (4, 'KA-02-EV-7733', 'BYD Atto 3', 'CCS2')
      `);
      [customers] = await pool.query(
        'SELECT customer_id, name, email, phone, city, pincode FROM CUSTOMER ORDER BY customer_id ASC'
      );
    }

    const [vehicles] = await pool.query(`
      SELECT
        v.customer_id,
        c.name AS customer_name,
        c.city,
        c.pincode,
        v.plate_number,
        v.model,
        v.connector_type,
        COUNT(s.session_id) AS completed_sessions,
        COALESCE(SUM(s.total_cost), 0) AS total_spend
      FROM VEHICLE v
      INNER JOIN CUSTOMER c ON v.customer_id = c.customer_id
      LEFT JOIN BOOKING b ON v.customer_id = b.customer_id AND v.plate_number = b.plate_number
      LEFT JOIN CHARGING_SESSION s ON b.booking_id = s.booking_id
      GROUP BY v.customer_id, c.name, c.city, c.pincode, v.plate_number, v.model, v.connector_type
      ORDER BY v.customer_id ASC, v.plate_number ASC
    `);

    const [hourlyDemand] = await pool.query(`
      SELECT
        HOUR(slot_start) AS hour_of_day,
        COUNT(booking_id) AS bookings
      FROM BOOKING
      GROUP BY HOUR(slot_start)
      ORDER BY hour_of_day ASC
    `);

    res.json({
      stations,
      chargingPoints,
      activeBookings,
      completedSessions,
      customers,
      vehicles,
      hourlyDemand
    });
  } catch (err) {
    console.error('GET /api/dashboard error:', err);
    res.status(500).json({ error: 'Database query failed: ' + err.message });
  }
});

// POST /api/customers -> Registers a new customer and their vehicle
app.post('/api/customers', async (req, res) => {
  const { name, email, phone, city, pincode, plate_number, model, connector_type } = req.body;

  if (!name || !phone || !plate_number || !model) {
    return res.status(400).json({
      error: 'Please provide Name, Phone, Vehicle Plate Number, and Vehicle Model.'
    });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [custResult] = await conn.query(
      `INSERT INTO CUSTOMER (name, email, phone, city, pincode)
       VALUES (?, ?, ?, ?, ?)`,
      [
        name.trim(),
        (email || `${name.trim().toLowerCase().replace(/\s+/g, '.')}@example.com`).trim(),
        phone.trim(),
        (city || 'Bengaluru').trim(),
        (pincode || '560001').trim()
      ]
    );

    const customerId = custResult.insertId;
    const cleanPlate = plate_number.trim().toUpperCase();
    const cleanConnector = connector_type || 'CCS2';

    await conn.query(
      `INSERT INTO VEHICLE (customer_id, plate_number, model, connector_type)
       VALUES (?, ?, ?, ?)`,
      [customerId, cleanPlate, model.trim(), cleanConnector]
    );

    await conn.commit();

    res.status(201).json({
      message: `Registered ${name.trim()} (${cleanPlate})`,
      customer_id: customerId,
      plate_number: cleanPlate
    });
  } catch (err) {
    await conn.rollback();
    console.error('POST /api/customers error:', err);
    res.status(500).json({ error: 'Registration failed: ' + err.message });
  } finally {
    conn.release();
  }
});

// POST /api/bookings -> Creates a new slot booking
app.post('/api/bookings', async (req, res) => {
  const { customer_id, plate_number, station_id, point_no, slot_start } = req.body;

  if (!customer_id || !plate_number || !station_id || !point_no || !slot_start) {
    return res.status(400).json({
      error: 'Missing required fields: customer_id, plate_number, station_id, point_no, slot_start.'
    });
  }

  // Normalize ISO datetime-local string (e.g., "2026-12-12T19:30" -> "2026-12-12 19:30:00")
  const formattedSlot = slot_start.replace('T', ' ').slice(0, 19);
  const finalSlotStart = formattedSlot.length === 16 ? `${formattedSlot}:00` : formattedSlot;

  try {
    const [pointRows] = await pool.query(
      'SELECT status FROM CHARGING_POINT WHERE station_id = ? AND point_no = ?',
      [station_id, point_no]
    );

    if (pointRows.length === 0) {
      return res.status(404).json({ error: 'Selected charging point does not exist.' });
    }

    if (pointRows[0].status === 'Maintenance') {
      return res.status(400).json({
        error: 'This charging point is currently under Maintenance. Please choose another charger.'
      });
    }

    const [result] = await pool.query(
      `INSERT INTO BOOKING (customer_id, plate_number, station_id, point_no, slot_start, status)
       VALUES (?, ?, ?, ?, ?, 'Booked')`,
      [customer_id, plate_number, station_id, point_no, finalSlotStart]
    );

    const [createdRows] = await pool.query(
      `SELECT
         b.booking_id, b.customer_id, c.name AS customer_name, b.plate_number,
         b.station_id, cs.station_name, b.point_no, b.slot_start, b.status
       FROM BOOKING b
       INNER JOIN CUSTOMER c ON b.customer_id = c.customer_id
       INNER JOIN CHARGING_STATION cs ON b.station_id = cs.station_id
       WHERE b.booking_id = ?`,
      [result.insertId]
    );

    res.status(201).json({
      message: 'Booking created successfully',
      booking: createdRows[0]
    });
  } catch (err) {
    console.error('POST /api/bookings error:', err);
    res.status(500).json({ error: 'Failed to create booking: ' + err.message });
  }
});

// POST /api/sessions -> Inserts into CHARGING_SESSION, firing trg_calculate_dynamic_bill
app.post('/api/sessions', async (req, res) => {
  const { booking_id, units_kwh } = req.body;
  const parsedUnits = Number(units_kwh);

  if (!booking_id || !Number.isFinite(parsedUnits) || parsedUnits <= 0) {
    return res.status(400).json({
      error: 'Please provide a valid booking_id and positive units_kwh.'
    });
  }

  try {
    const [bookingCheck] = await pool.query(
      'SELECT booking_id, status FROM BOOKING WHERE booking_id = ?',
      [booking_id]
    );

    if (bookingCheck.length === 0) {
      return res.status(404).json({ error: 'Booking not found.' });
    }

    if (bookingCheck[0].status === 'Completed') {
      return res.status(400).json({ error: 'This booking has already been completed.' });
    }

    // Insert triggers trg_calculate_dynamic_bill BEFORE INSERT ON CHARGING_SESSION
    const [insertResult] = await pool.query(
      'INSERT INTO CHARGING_SESSION (booking_id, units_kwh) VALUES (?, ?)',
      [booking_id, parsedUnits]
    );

    // Query and return the newly inserted session row with exact trigger-computed columns
    const [sessionRows] = await pool.query(
      `SELECT
        s.session_id,
        s.booking_id,
        s.units_kwh,
        s.is_peak_hour,
        s.total_cost,
        b.slot_start,
        b.status AS booking_status,
        b.plate_number,
        b.point_no,
        c.name AS customer_name,
        v.model AS vehicle_model,
        cs.station_id,
        cs.station_name,
        cs.base_rate_per_kwh,
        cs.peak_multiplier
      FROM CHARGING_SESSION s
      INNER JOIN BOOKING b ON s.booking_id = b.booking_id
      INNER JOIN CUSTOMER c ON b.customer_id = c.customer_id
      INNER JOIN VEHICLE v ON b.customer_id = v.customer_id AND b.plate_number = v.plate_number
      INNER JOIN CHARGING_STATION cs ON b.station_id = cs.station_id
      WHERE s.session_id = ?`,
      [insertResult.insertId]
    );

    res.status(201).json({
      message: 'Session completed and dynamic bill calculated via MySQL trigger.',
      session: sessionRows[0]
    });
  } catch (err) {
    console.error('POST /api/sessions error:', err);
    res.status(500).json({ error: 'Failed to complete session: ' + err.message });
  }
});

// GET /api/queries/:id -> Executes Viva SQL Query 1 through 10
app.get('/api/queries/:id', async (req, res) => {
  const id = Number(req.params.id);
  const queryObj = VIVA_QUERIES[id];

  if (!queryObj) {
    return res.status(404).json({ error: 'Query ID must be between 1 and 10.' });
  }

  try {
    const [rows] = await pool.query(queryObj.sql);
    res.json({
      id: queryObj.id,
      title: queryObj.title,
      description: queryObj.description,
      sql: queryObj.sql,
      rows
    });
  } catch (err) {
    console.error(`GET /api/queries/${id} error:`, err);
    res.status(500).json({ error: 'Query execution failed: ' + err.message });
  }
});

// Fallback to frontend index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(frontendPath, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`VoltGrid / EV OS server running at http://localhost:${PORT}`);
});
