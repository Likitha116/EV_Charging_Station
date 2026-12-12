# VoltGrid / EV OS — EV Charging Station Management System

A full-stack DBMS mini-project built with **MySQL**, **Node.js + Express**, and **HTML5 / CSS3 / Vanilla JavaScript (with Chart.js)** featuring a 3-column organic Bento-grid dashboard, a live MySQL Dynamic Peak-Hour Billing trigger (`trg_calculate_dynamic_bill`), and an interactive **Viva SQL Query Runner** (`Q1`–`Q10`).

---

## Quick Start (3 Steps)

### Step 1: Run `database.sql` in MySQL
Open MySQL Workbench or the MySQL CLI and execute `database.sql` to create the `ev_simple_db` database, 6 tables (Strong & Weak Entities), the `trg_calculate_dynamic_bill` trigger, the `vw_station_summary` view, sample seed data, and the 10 viva queries:

```sql
SOURCE path/to/EV_Charging_Station/database.sql;
```

### Step 2: Configure DB Password & Start the Backend
Open `backend/server.js` and update `password` in `dbConfig` (line 16) to match your local MySQL root password (or set the `DB_PASSWORD` environment variable). Then install dependencies and start the Express server:

```bash
cd backend
npm install
npm start
```

### Step 3: Open the Dashboard
Visit **[http://localhost:3000](http://localhost:3000)** in your browser.

---

## Project Structure

- `database.sql` — MySQL schema (`CUSTOMER`, `VEHICLE`, `CHARGING_STATION`, `CHARGING_POINT`, `BOOKING`, `CHARGING_SESSION`), `trg_calculate_dynamic_bill` trigger, `vw_station_summary` view, sample data, and 10 Viva SQL queries.
- `backend/package.json` & `backend/server.js` — Express REST API (`GET /api/dashboard`, `POST /api/bookings`, `POST /api/sessions`, `GET /api/queries/:id`) serving the frontend.
- `frontend/index.html`, `frontend/style.css`, `frontend/app.js` — 3-column Bento-grid dashboard with slot booking presets, SVG radial peak-load gauge, 24-hour peak window timeline, Chart.js station revenue chart, Deep Sage Dynamic Billing panel, and 10-query Viva SQL Runner.
