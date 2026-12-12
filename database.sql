-- ============================================================================
-- EV Charging Station Management System (VoltGrid / EV OS)
-- Database: ev_simple_db (MySQL 8.0+)
-- Covers: Strong Entities, Weak Entities, Composite Attributes, Views,
--         Dynamic Peak-Hour Billing Trigger, Sample Data, and 10 Viva Queries
-- ============================================================================

DROP DATABASE IF EXISTS ev_simple_db;
CREATE DATABASE ev_simple_db;
USE ev_simple_db;

-- ----------------------------------------------------------------------------
-- 1. CUSTOMER (Strong Entity + Composite Address: city, pincode)
-- ----------------------------------------------------------------------------
CREATE TABLE CUSTOMER (
    customer_id INT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(100) UNIQUE NOT NULL,
    phone VARCHAR(15),
    city VARCHAR(50),
    pincode VARCHAR(10)
);

-- ----------------------------------------------------------------------------
-- 2. VEHICLE (Weak Entity dependent on CUSTOMER; Partial Key: plate_number)
-- ----------------------------------------------------------------------------
CREATE TABLE VEHICLE (
    customer_id INT NOT NULL,
    plate_number VARCHAR(20) NOT NULL,
    model VARCHAR(50) NOT NULL,
    connector_type ENUM('CCS2', 'Type2') NOT NULL,
    PRIMARY KEY (customer_id, plate_number),
    FOREIGN KEY (customer_id) REFERENCES CUSTOMER(customer_id)
        ON DELETE CASCADE
        ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 3. CHARGING_STATION (Strong Entity)
-- ----------------------------------------------------------------------------
CREATE TABLE CHARGING_STATION (
    station_id INT PRIMARY KEY AUTO_INCREMENT,
    station_name VARCHAR(100) NOT NULL,
    location VARCHAR(100) NOT NULL,
    base_rate_per_kwh DECIMAL(6,2) NOT NULL,
    peak_multiplier DECIMAL(4,2) DEFAULT 1.50
);

-- ----------------------------------------------------------------------------
-- 4. CHARGING_POINT (Weak Entity dependent on CHARGING_STATION; Partial Key: point_no)
-- ----------------------------------------------------------------------------
CREATE TABLE CHARGING_POINT (
    station_id INT NOT NULL,
    point_no INT NOT NULL,
    power_kw INT NOT NULL,
    status ENUM('Available', 'Occupied', 'Maintenance') DEFAULT 'Available',
    PRIMARY KEY (station_id, point_no),
    FOREIGN KEY (station_id) REFERENCES CHARGING_STATION(station_id)
        ON DELETE CASCADE
        ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 5. BOOKING (Strong Entity linking VEHICLE & CHARGING_POINT)
-- ----------------------------------------------------------------------------
CREATE TABLE BOOKING (
    booking_id INT PRIMARY KEY AUTO_INCREMENT,
    customer_id INT NOT NULL,
    plate_number VARCHAR(20) NOT NULL,
    station_id INT NOT NULL,
    point_no INT NOT NULL,
    slot_start DATETIME NOT NULL,
    status ENUM('Booked', 'Completed') DEFAULT 'Booked',
    FOREIGN KEY (customer_id, plate_number) REFERENCES VEHICLE(customer_id, plate_number)
        ON DELETE CASCADE
        ON UPDATE CASCADE,
    FOREIGN KEY (station_id, point_no) REFERENCES CHARGING_POINT(station_id, point_no)
        ON DELETE CASCADE
        ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- 6. CHARGING_SESSION (1:1 with BOOKING)
-- ----------------------------------------------------------------------------
CREATE TABLE CHARGING_SESSION (
    session_id INT PRIMARY KEY AUTO_INCREMENT,
    booking_id INT UNIQUE NOT NULL,
    units_kwh DECIMAL(6,2) NOT NULL,
    is_peak_hour BOOLEAN DEFAULT FALSE,
    total_cost DECIMAL(8,2) DEFAULT 0.00,
    FOREIGN KEY (booking_id) REFERENCES BOOKING(booking_id)
        ON DELETE CASCADE
        ON UPDATE CASCADE
);

-- ----------------------------------------------------------------------------
-- STANDOUT TRIGGER: Dynamic Peak-Hour Billing Engine
-- Peak Window: 6:00 PM - 10:00 PM (HOUR(slot_start) >= 18 AND HOUR(slot_start) < 22)
-- ----------------------------------------------------------------------------
DELIMITER $$

CREATE TRIGGER trg_calculate_dynamic_bill
BEFORE INSERT ON CHARGING_SESSION
FOR EACH ROW
BEGIN
    DECLARE v_slot_start DATETIME;
    DECLARE v_base_rate DECIMAL(6,2);
    DECLARE v_peak_mult DECIMAL(4,2);
    DECLARE v_hour INT;

    -- Fetch slot_start from BOOKING and tariff rates from CHARGING_STATION
    SELECT b.slot_start, s.base_rate_per_kwh, s.peak_multiplier
    INTO v_slot_start, v_base_rate, v_peak_mult
    FROM BOOKING b
    INNER JOIN CHARGING_STATION s ON b.station_id = s.station_id
    WHERE b.booking_id = NEW.booking_id;

    SET v_hour = HOUR(v_slot_start);

    IF v_hour >= 18 AND v_hour < 22 THEN
        SET NEW.is_peak_hour = TRUE;
        SET NEW.total_cost = ROUND(NEW.units_kwh * v_base_rate * v_peak_mult, 2);
    ELSE
        SET NEW.is_peak_hour = FALSE;
        SET NEW.total_cost = ROUND(NEW.units_kwh * v_base_rate, 2);
    END IF;

    -- Mark booking as Completed automatically
    UPDATE BOOKING
    SET status = 'Completed'
    WHERE booking_id = NEW.booking_id;
END$$

DELIMITER ;

-- ----------------------------------------------------------------------------
-- VIEW: vw_station_summary
-- Aggregates sessions, kWh dispensed, and revenue per charging station
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_station_summary AS
SELECT
    cs.station_id,
    cs.station_name,
    cs.location,
    cs.base_rate_per_kwh,
    cs.peak_multiplier,
    COUNT(s.session_id) AS total_sessions,
    COALESCE(SUM(s.units_kwh), 0) AS total_units_kwh,
    COALESCE(SUM(s.total_cost), 0) AS total_revenue
FROM CHARGING_STATION cs
LEFT JOIN BOOKING b ON cs.station_id = b.station_id
LEFT JOIN CHARGING_SESSION s ON b.booking_id = s.booking_id
GROUP BY
    cs.station_id,
    cs.station_name,
    cs.location,
    cs.base_rate_per_kwh,
    cs.peak_multiplier;

-- ============================================================================
-- SAMPLE DATA (Pre-populated for immediate dashboard & trigger demo)
-- ============================================================================

-- 4 Customers (with composite address fields: city, pincode)
INSERT INTO CUSTOMER (name, email, phone, city, pincode) VALUES
('Aarav Mehta', 'aarav.mehta@example.com', '9845011223', 'Bengaluru', '560038'),
('Diya Sharma', 'diya.sharma@example.com', '9880223344', 'Bengaluru', '560034'),
('Rohan Nair', 'rohan.nair@example.com', '9900112255', 'Bengaluru', '560066'),
('Sneha Iyer', 'sneha.iyer@example.com', '9741556677', 'Bengaluru', '560001');

-- 4 Vehicles (Weak Entity dependent on CUSTOMER)
INSERT INTO VEHICLE (customer_id, plate_number, model, connector_type) VALUES
(1, 'KA-01-EV-4021', 'Tata Nexon EV Max', 'CCS2'),
(2, 'KA-03-EV-8812', 'MG ZS EV', 'CCS2'),
(3, 'KA-05-EV-1940', 'Hyundai Kona Electric', 'Type2'),
(4, 'KA-02-EV-7733', 'BYD Atto 3', 'CCS2');

-- 3 Charging Stations
INSERT INTO CHARGING_STATION (station_name, location, base_rate_per_kwh, peak_multiplier) VALUES
('Indiranagar Hub', '100 Feet Road, Indiranagar', 14.00, 1.50),
('Koramangala FastCharge', '80 Feet Road, Koramangala', 16.00, 1.50),
('Whitefield Tech Park', 'ITPL Main Road, Whitefield', 12.50, 1.50);

-- 6 Charging Points (2 per station; Weak Entity dependent on CHARGING_STATION)
INSERT INTO CHARGING_POINT (station_id, point_no, power_kw, status) VALUES
(1, 1, 60, 'Available'),
(1, 2, 22, 'Occupied'),
(2, 1, 120, 'Available'),
(2, 2, 60, 'Available'),
(3, 1, 50, 'Occupied'),
(3, 2, 22, 'Maintenance');

-- 6 Bookings (4 Completed across off-peak & peak hours + 2 Active 'Booked' slots for live demo)
-- Note: Booking 3 uses customer 3; let's keep customer 4's vehicle unbooked? Wait: Q4 checks "Registered vehicles with zero bookings so far".
-- Let's make sure customer 4's vehicle (KA-02-EV-7733) has 0 bookings so Q4 returns a meaningful row!
-- Let's assign the 6 bookings among customers 1, 2, and 3 (mix of off-peak and peak slots).
INSERT INTO BOOKING (customer_id, plate_number, station_id, point_no, slot_start, status) VALUES
-- Completed Off-Peak & Peak sessions (Bookings 1..4)
(1, 'KA-01-EV-4021', 1, 1, '2026-12-11 10:30:00', 'Booked'), -- Off-peak (10 AM) -> 14.00 * 32.50 = 455.00
(2, 'KA-03-EV-8812', 2, 1, '2026-12-11 19:15:00', 'Booked'), -- Peak (7 PM)     -> 16.00 * 1.5 * 41.00 = 984.00
(1, 'KA-01-EV-4021', 2, 2, '2026-12-11 20:45:00', 'Booked'), -- Peak (8 PM)     -> 16.00 * 1.5 * 28.00 = 672.00
(3, 'KA-05-EV-1940', 3, 1, '2026-12-12 09:15:00', 'Booked'), -- Off-peak (9 AM) -> 12.50 * 24.00 = 300.00
-- Active 'Booked' slots ready for live trigger demo in the UI (Bookings 5 & 6)
(2, 'KA-03-EV-8812', 1, 2, '2026-12-12 19:30:00', 'Booked'), -- Peak slot (7:30 PM, 1.5x)
(3, 'KA-05-EV-1940', 3, 1, '2026-12-12 14:00:00', 'Booked'); -- Off-Peak slot (2:00 PM, 1.0x)

-- 4 Completed Charging Sessions (trigger trg_calculate_dynamic_bill fires on each!)
INSERT INTO CHARGING_SESSION (booking_id, units_kwh) VALUES
(1, 32.50),
(2, 41.00),
(3, 28.00),
(4, 24.00);

-- ============================================================================
-- 10 VIVA SQL QUERIES (Demonstrating Core DBMS Concepts)
-- ============================================================================

-- Q1: 4-Table INNER JOIN (Session receipt with customer, vehicle, station, and peak flag)
SELECT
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
ORDER BY s.session_id DESC;

-- Q2: GROUP BY + HAVING (Stations generating total revenue above Rs. 500)
SELECT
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
ORDER BY total_revenue DESC;

-- Q3: Subquery (Sessions consuming more kWh than the overall average)
SELECT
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
ORDER BY s.units_kwh DESC;

-- Q4: Anti-Join / NOT IN (Registered vehicles with zero bookings so far)
SELECT
    v.customer_id,
    c.name AS owner_name,
    v.plate_number,
    v.model,
    v.connector_type
FROM VEHICLE v
INNER JOIN CUSTOMER c ON v.customer_id = c.customer_id
WHERE (v.customer_id, v.plate_number) NOT IN (
    SELECT customer_id, plate_number FROM BOOKING
);

-- Q5: Aggregate & CASE WHEN (Peak vs. Off-Peak session count and revenue breakdown)
SELECT
    CASE
        WHEN is_peak_hour = TRUE THEN 'Peak Window (18:00 - 22:00)'
        ELSE 'Off-Peak Window'
    END AS pricing_window,
    COUNT(session_id) AS session_count,
    ROUND(SUM(units_kwh), 2) AS total_kwh,
    ROUND(SUM(total_cost), 2) AS total_revenue,
    ROUND(AVG(total_cost), 2) AS avg_bill
FROM CHARGING_SESSION
GROUP BY is_peak_hour;

-- Q6: LEFT JOIN + COALESCE (All charging points and total kWh dispensed including unused chargers)
SELECT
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
ORDER BY cp.station_id, cp.point_no;

-- Q7: View Query (Station performance summary from vw_station_summary)
SELECT *
FROM vw_station_summary
ORDER BY total_revenue DESC;

-- Q8: Weak Entity Composite Key Lookup (All chargers belonging to Station 1 with status)
SELECT
    cs.station_id,
    cs.station_name,
    cp.point_no,
    cp.power_kw,
    cp.status
FROM CHARGING_POINT cp
INNER JOIN CHARGING_STATION cs ON cp.station_id = cs.station_id
WHERE cp.station_id = 1
ORDER BY cp.point_no;

-- Q9: Date/Hour Extraction (Demand distribution across hours of the day)
SELECT
    HOUR(slot_start) AS hour_of_day,
    CASE
        WHEN HOUR(slot_start) >= 18 AND HOUR(slot_start) < 22 THEN 'Peak (1.5x)'
        ELSE 'Off-Peak (1.0x)'
    END AS tariff_window,
    COUNT(booking_id) AS booking_count
FROM BOOKING
GROUP BY HOUR(slot_start), tariff_window
ORDER BY hour_of_day ASC;

-- Q10: Correlated Subquery (Customers who have booked at least one peak-hour session)
SELECT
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
);
