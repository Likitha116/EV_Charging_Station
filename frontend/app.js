const API_BASE = '';

let dashboardData = null;
let revenueChart = null;
let activeQueryId = 1;

// DOM References
const dbStatusPill = document.getElementById('dbStatusPill');
const globalAlert = document.getElementById('globalAlert');
const globalAlertText = document.getElementById('globalAlertText');
const globalAlertClose = document.getElementById('globalAlertClose');

const tabDashboard = document.getElementById('tabDashboard');
const tabSqlRunner = document.getElementById('tabSqlRunner');
const viewDashboard = document.getElementById('viewDashboard');
const viewSqlRunner = document.getElementById('viewSqlRunner');

// KPIs
const kpiStations = document.getElementById('kpiStations');
const kpiChargers = document.getElementById('kpiChargers');
const kpiPeakMult = document.getElementById('kpiPeakMult');
const kpiRevenue = document.getElementById('kpiRevenue');

// Left Column
const stationList = document.getElementById('stationList');
const availableCountBadge = document.getElementById('availableCountBadge');
const bookingForm = document.getElementById('bookingForm');
const bookingVehicle = document.getElementById('bookingVehicle');
const bookingCharger = document.getElementById('bookingCharger');
const bookingSlotStart = document.getElementById('bookingSlotStart');
const presetOffPeak = document.getElementById('presetOffPeak');
const presetPeak = document.getElementById('presetPeak');
const slotPreviewBar = document.getElementById('slotPreviewBar');
const slotPreviewText = document.getElementById('slotPreviewText');

// Center Column
const gaugeProgressCircle = document.getElementById('gaugeProgressCircle');
const gaugeValue = document.getElementById('gaugeValue');
const metricTotalKwh = document.getElementById('metricTotalKwh');
const metricPeakShare = document.getElementById('metricPeakShare');
const metricActiveBookings = document.getElementById('metricActiveBookings');
const timelineBars = document.getElementById('timelineBars');
const chartSessionsBadge = document.getElementById('chartSessionsBadge');

// Right Column (Deep Sage Dynamic Billing Engine)
const sessionForm = document.getElementById('sessionForm');
const sessionBookingSelect = document.getElementById('sessionBookingSelect');
const sessionUnitsInput = document.getElementById('sessionUnitsInput');
const billingResultTitle = document.getElementById('billingResultTitle');
const billingPeakBadge = document.getElementById('billingPeakBadge');
const resBaseRate = document.getElementById('resBaseRate');
const resMultiplier = document.getElementById('resMultiplier');
const resFormula = document.getElementById('resFormula');
const resTotalCost = document.getElementById('resTotalCost');
const receiptsList = document.getElementById('receiptsList');
const receiptsCount = document.getElementById('receiptsCount');

// SQL Runner View
const queryPillGrid = document.getElementById('queryPillGrid');
const sqlQueryIdLabel = document.getElementById('sqlQueryIdLabel');
const sqlQueryTitle = document.getElementById('sqlQueryTitle');
const sqlQueryDesc = document.getElementById('sqlQueryDesc');
const sqlCodeBlock = document.getElementById('sqlCodeBlock');
const sqlRowCountBadge = document.getElementById('sqlRowCountBadge');
const sqlResultTableWrap = document.getElementById('sqlResultTableWrap');
const copySqlBtn = document.getElementById('copySqlBtn');

// ============================================================================
// Utilities
// ============================================================================

function showAlert(message, type = 'error') {
  globalAlertText.textContent = message;
  globalAlert.classList.remove('hidden', 'success');
  if (type === 'success') {
    globalAlert.classList.add('success');
  }
}

function hideAlert() {
  globalAlert.classList.add('hidden');
}

function formatINR(value) {
  const num = Number(value || 0);
  return '₹' + num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function formatDateTime(dateInput) {
  if (!dateInput) return '—';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return String(dateInput);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
}

function toLocalInputValue(dateObj) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}T${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ============================================================================
// View Switching
// ============================================================================

function switchView(viewName) {
  const isDashboard = viewName === 'dashboard';
  tabDashboard.classList.toggle('active', isDashboard);
  tabSqlRunner.classList.toggle('active', !isDashboard);
  tabDashboard.setAttribute('aria-selected', String(isDashboard));
  tabSqlRunner.setAttribute('aria-selected', String(!isDashboard));

  viewDashboard.classList.toggle('hidden', !isDashboard);
  viewSqlRunner.classList.toggle('hidden', isDashboard);

  if (!isDashboard) {
    runVivaQuery(activeQueryId);
  }
}

tabDashboard.addEventListener('click', () => switchView('dashboard'));
tabSqlRunner.addEventListener('click', () => switchView('sql-runner'));
globalAlertClose.addEventListener('click', hideAlert);

// ============================================================================
// Load Dashboard Data
// ============================================================================

async function loadDashboard() {
  try {
    const res = await fetch(`${API_BASE}/api/dashboard`);
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${res.status}`);
    }
    dashboardData = await res.json();
    dbStatusPill.classList.remove('offline');
    dbStatusPill.innerHTML = '<span class="status-dot"></span><span>MySQL Live</span>';

    renderKPIs(dashboardData);
    renderStations(dashboardData);
    populateBookingDropdowns(dashboardData);
    renderGaugeAndMetrics(dashboardData);
    renderTimeline(dashboardData);
    renderStationRevenueChart(dashboardData);
    populateSessionBookingSelect(dashboardData);
    renderReceipts(dashboardData);
  } catch (err) {
    dbStatusPill.classList.add('offline');
    dbStatusPill.innerHTML = '<span class="status-dot"></span><span>DB Offline</span>';
    showAlert(`Unable to connect to MySQL backend: ${err.message}. Check database.sql & backend/server.js password.`);
  }
}

function renderKPIs(data) {
  const totalStations = data.stations.length;
  const availablePoints = data.chargingPoints.filter((p) => p.status === 'Available').length;
  const totalPoints = data.chargingPoints.length;
  const totalRevenue = data.stations.reduce((sum, s) => sum + Number(s.total_revenue || 0), 0);
  const peakMult = data.stations[0]?.peak_multiplier ?? 1.5;

  kpiStations.textContent = String(totalStations);
  kpiChargers.textContent = `${availablePoints} / ${totalPoints}`;
  kpiPeakMult.textContent = `${Number(peakMult).toFixed(1)}x`;
  kpiRevenue.textContent = formatINR(totalRevenue);
}

function renderStations(data) {
  const { stations, chargingPoints } = data;
  const availableCount = chargingPoints.filter((p) => p.status === 'Available').length;
  availableCountBadge.textContent = `${availableCount} Available`;

  if (!stations.length) {
    stationList.innerHTML = '<div class="empty-state">No stations found.</div>';
    return;
  }

  stationList.innerHTML = stations
    .map((st) => {
      const points = chargingPoints.filter((cp) => cp.station_id === st.station_id);
      const pointsHtml = points
        .map((cp) => {
          const isMaint = cp.status === 'Maintenance';
          const pillClass =
            cp.status === 'Available'
              ? 'pill-mint'
              : cp.status === 'Occupied'
              ? 'pill-peach'
              : 'pill-neutral';
          return `
            <button
              type="button"
              class="point-chip ${isMaint ? 'disabled' : ''}"
              data-station="${cp.station_id}"
              data-point="${cp.point_no}"
              ${isMaint ? 'disabled' : ''}
              title="${isMaint ? 'Under Maintenance' : 'Click to select for booking'}"
            >
              <span class="point-meta">P${cp.point_no} · ${cp.power_kw}kW</span>
              <span class="pill-badge ${pillClass}">${escapeHtml(cp.status)}</span>
            </button>
          `;
        })
        .join('');

      return `
        <div class="station-item">
          <div class="station-top">
            <div>
              <div class="station-name">${escapeHtml(st.station_name)}</div>
              <div class="station-loc">${escapeHtml(st.location)}</div>
            </div>
            <span class="station-rate tabular-num">₹${Number(st.base_rate_per_kwh).toFixed(2)}/kWh</span>
          </div>
          <div class="point-chips">${pointsHtml}</div>
        </div>
      `;
    })
    .join('');

  stationList.querySelectorAll('.point-chip:not(.disabled)').forEach((btn) => {
    btn.addEventListener('click', () => {
      const value = `${btn.dataset.station}|${btn.dataset.point}`;
      bookingCharger.value = value;
      bookingCharger.focus();
    });
  });
}

function populateBookingDropdowns(data) {
  const prevVehicle = bookingVehicle.value;
  bookingVehicle.innerHTML = data.vehicles
    .map(
      (v) =>
        `<option value="${v.customer_id}|${escapeHtml(v.plate_number)}">${escapeHtml(v.customer_name)} — ${escapeHtml(v.model)} (${escapeHtml(v.plate_number)} · ${escapeHtml(v.connector_type)})</option>`
    )
    .join('');
  if (prevVehicle && [...bookingVehicle.options].some((o) => o.value === prevVehicle)) {
    bookingVehicle.value = prevVehicle;
  }

  const prevCharger = bookingCharger.value;
  bookingCharger.innerHTML = data.chargingPoints
    .map((cp) => {
      const disabled = cp.status === 'Maintenance' ? 'disabled' : '';
      return `<option value="${cp.station_id}|${cp.point_no}" ${disabled}>${escapeHtml(cp.station_name)} — Point #${cp.point_no} (${cp.power_kw}kW · ${cp.status})</option>`;
    })
    .join('');
  if (prevCharger && [...bookingCharger.options].some((o) => o.value === prevCharger)) {
    bookingCharger.value = prevCharger;
  }
}

// ============================================================================
// Booking Form & Quick Presets
// ============================================================================

function updateSlotPreview() {
  const val = bookingSlotStart.value;
  slotPreviewBar.classList.remove('is-peak', 'is-offpeak');
  if (!val) {
    slotPreviewText.textContent = 'Select a time to preview tariff tier';
    return;
  }
  const hour = new Date(val).getHours();
  if (hour >= 18 && hour < 22) {
    slotPreviewBar.classList.add('is-peak');
    slotPreviewText.textContent = 'Peak Window (18:00–22:00) · Trigger will apply 1.5x multiplier';
  } else {
    slotPreviewBar.classList.add('is-offpeak');
    slotPreviewText.textContent = 'Off-Peak Window · Standard 1.0x base rate applies';
  }
}

function setPresetTime(hour, minute) {
  const now = new Date();
  now.setHours(hour, minute, 0, 0);
  bookingSlotStart.value = toLocalInputValue(now);
  updateSlotPreview();
}

presetOffPeak.addEventListener('click', () => setPresetTime(10, 30));
presetPeak.addEventListener('click', () => setPresetTime(19, 30));
bookingSlotStart.addEventListener('input', updateSlotPreview);

bookingForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAlert();

  const [customer_id, plate_number] = bookingVehicle.value.split('|');
  const [station_id, point_no] = bookingCharger.value.split('|');
  const slot_start = bookingSlotStart.value;

  if (!customer_id || !plate_number || !station_id || !point_no || !slot_start) {
    showAlert('Please complete all booking fields before submitting.');
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_id: Number(customer_id),
        plate_number,
        station_id: Number(station_id),
        point_no: Number(point_no),
        slot_start
      })
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Booking failed');
    }

    showAlert(
      `Booking #${data.booking.booking_id} created at ${data.booking.station_name} (${formatDateTime(data.booking.slot_start)}). Ready in the Dynamic Billing Engine!`,
      'success'
    );
    await loadDashboard();
    sessionBookingSelect.value = String(data.booking.booking_id);
    previewSelectedBooking();
  } catch (err) {
    showAlert(err.message);
  }
});

// ============================================================================
// Center Column: Gauge, 24h Timeline, Chart.js Revenue Chart
// ============================================================================

function renderGaugeAndMetrics(data) {
  const sessions = data.completedSessions;
  const totalRev = sessions.reduce((acc, s) => acc + Number(s.total_cost || 0), 0);
  const peakRev = sessions
    .filter((s) => Boolean(s.is_peak_hour))
    .reduce((acc, s) => acc + Number(s.total_cost || 0), 0);

  const peakSharePct = totalRev > 0 ? Math.round((peakRev / totalRev) * 100) : 0;
  const circumference = 552.92;
  const offset = circumference - (peakSharePct / 100) * circumference;

  gaugeProgressCircle.style.strokeDashoffset = String(offset);
  gaugeValue.textContent = `${peakSharePct}%`;

  const totalKwh = sessions.reduce((acc, s) => acc + Number(s.units_kwh || 0), 0);
  const peakSessionsCount = sessions.filter((s) => Boolean(s.is_peak_hour)).length;

  metricTotalKwh.textContent = `${totalKwh.toFixed(1)} kWh`;
  metricPeakShare.textContent = `${peakSessionsCount} / ${sessions.length}`;
  metricActiveBookings.textContent = String(data.activeBookings.length);
}

function renderTimeline(data) {
  const hourCounts = new Array(24).fill(0);
  (data.hourlyDemand || []).forEach((row) => {
    const h = Number(row.hour_of_day);
    if (h >= 0 && h < 24) {
      hourCounts[h] = Number(row.bookings || 0);
    }
  });
  const maxCount = Math.max(1, ...hourCounts);

  timelineBars.innerHTML = hourCounts
    .map((count, hour) => {
      const isPeak = hour >= 18 && hour < 22;
      const heightPct = count > 0 ? Math.max(28, Math.round((count / maxCount) * 100)) : 16;
      const cls = [
        't-bar',
        isPeak ? 'peak-window' : '',
        count > 0 ? 'has-booking' : ''
      ]
        .filter(Boolean)
        .join(' ');
      const labelHour = `${String(hour).padStart(2, '0')}:00`;
      return `
        <div class="t-bar-wrap" title="${labelHour} · ${count} booking(s) · ${isPeak ? 'Peak 1.5x' : 'Off-Peak 1.0x'}">
          <div class="${cls}" style="height: ${heightPct}%"></div>
        </div>
      `;
    })
    .join('');
}

function renderStationRevenueChart(data) {
  const stations = data.stations;
  const sessions = data.completedSessions;
  chartSessionsBadge.textContent = `${sessions.length} Sessions`;

  const labels = stations.map((s) => s.station_name.replace(' FastCharge', '').replace(' Tech Park', ''));
  const offPeakRev = stations.map((st) =>
    sessions
      .filter((s) => s.station_id === st.station_id && !s.is_peak_hour)
      .reduce((sum, s) => sum + Number(s.total_cost || 0), 0)
  );
  const peakRev = stations.map((st) =>
    sessions
      .filter((s) => s.station_id === st.station_id && Boolean(s.is_peak_hour))
      .reduce((sum, s) => sum + Number(s.total_cost || 0), 0)
  );

  const ctx = document.getElementById('stationRevenueChart').getContext('2d');
  if (revenueChart) {
    revenueChart.destroy();
  }

  revenueChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Off-Peak Revenue (₹)',
          data: offPeakRev,
          backgroundColor: '#6E806F',
          borderRadius: 8,
          barPercentage: 0.65
        },
        {
          label: 'Peak 1.5x Revenue (₹)',
          data: peakRev,
          backgroundColor: '#D97854',
          borderRadius: 8,
          barPercentage: 0.65
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            usePointStyle: true,
            pointStyle: 'circle',
            color: '#7A847C',
            font: {
              family: 'Plus Jakarta Sans',
              size: 11,
              weight: '600'
            }
          }
        },
        tooltip: {
          backgroundColor: '#1E2420',
          titleFont: { family: 'Plus Jakarta Sans' },
          bodyFont: { family: 'Plus Jakarta Sans' },
          callbacks: {
            label: (ctxItem) => `${ctxItem.dataset.label}: ₹${Number(ctxItem.parsed.y).toFixed(2)}`
          }
        }
      },
      scales: {
        x: {
          stacked: true,
          grid: { display: false },
          ticks: {
            color: '#7A847C',
            font: { family: 'Plus Jakarta Sans', size: 11, weight: '600' }
          }
        },
        y: {
          stacked: true,
          beginAtZero: true,
          grid: { color: '#EDF1ED' },
          ticks: {
            color: '#7A847C',
            font: { family: 'Plus Jakarta Sans', size: 11 },
            callback: (v) => `₹${v}`
          }
        }
      }
    }
  });
}

// ============================================================================
// Right Column: Dynamic Peak-Hour Billing Engine (Trigger Demo)
// ============================================================================

function populateSessionBookingSelect(data) {
  const bookings = data.activeBookings;
  if (!bookings.length) {
    sessionBookingSelect.innerHTML = '<option value="">No active bookings — book a slot on the left</option>';
    return;
  }

  const prev = sessionBookingSelect.value;
  sessionBookingSelect.innerHTML = bookings
    .map((b) => {
      const peakLabel = b.is_peak_slot ? 'PEAK 1.5x' : 'OFF-PEAK 1.0x';
      return `<option value="${b.booking_id}">#${b.booking_id} · ${escapeHtml(b.customer_name)} · ${escapeHtml(b.station_name)} (${formatDateTime(b.slot_start)} · ${peakLabel})</option>`;
    })
    .join('');

  if (prev && [...sessionBookingSelect.options].some((o) => o.value === prev)) {
    sessionBookingSelect.value = prev;
  }
  previewSelectedBooking();
}

function previewSelectedBooking() {
  if (!dashboardData) return;
  const bookingId = Number(sessionBookingSelect.value);
  const booking = dashboardData.activeBookings.find((b) => b.booking_id === bookingId);

  if (!booking) {
    resBaseRate.textContent = '—';
    resMultiplier.textContent = '—';
    billingPeakBadge.textContent = 'READY';
    billingPeakBadge.className = 'pill-badge pill-mint';
    resFormula.textContent = 'Create or select an active booking to run trigger';
    resTotalCost.textContent = '₹0.00';
    return;
  }

  const units = Number(sessionUnitsInput.value || 0);
  const baseRate = Number(booking.base_rate_per_kwh);
  const isPeak = Boolean(booking.is_peak_slot);
  const mult = isPeak ? Number(booking.peak_multiplier) : 1.0;

  billingResultTitle.textContent = `Preview · Booking #${booking.booking_id}`;
  resBaseRate.textContent = `₹${baseRate.toFixed(2)}/kWh`;
  resMultiplier.textContent = isPeak ? `Yes (${mult.toFixed(1)}x)` : 'No (1.0x)';
  billingPeakBadge.textContent = isPeak ? 'PEAK 1.5x' : 'OFF-PEAK 1.0x';
  billingPeakBadge.className = `pill-badge ${isPeak ? 'pill-peach' : 'pill-mint'}`;
  resFormula.textContent = `${units.toFixed(1)} kWh × ₹${baseRate.toFixed(2)} × ${mult.toFixed(1)}x (click button to execute MySQL trigger)`;
  resTotalCost.textContent = formatINR(units * baseRate * mult);
}

sessionBookingSelect.addEventListener('change', previewSelectedBooking);
sessionUnitsInput.addEventListener('input', previewSelectedBooking);

document.querySelectorAll('.kwh-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    sessionUnitsInput.value = chip.dataset.kwh;
    previewSelectedBooking();
  });
});

sessionForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAlert();

  const booking_id = Number(sessionBookingSelect.value);
  const units_kwh = Number(sessionUnitsInput.value);

  if (!booking_id || !Number.isFinite(units_kwh) || units_kwh <= 0) {
    showAlert('Select an active booking and enter a positive kWh value.');
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ booking_id, units_kwh })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to complete charging session');
    }

    const s = data.session;
    const isPeak = Boolean(s.is_peak_hour);
    const appliedMult = isPeak ? Number(s.peak_multiplier) : 1.0;

    billingResultTitle.textContent = `Trigger Result · Session #${s.session_id}`;
    billingPeakBadge.textContent = isPeak ? `PEAK ${appliedMult.toFixed(1)}x` : 'OFF-PEAK 1.0x';
    billingPeakBadge.className = `pill-badge ${isPeak ? 'pill-peach' : 'pill-mint'}`;
    resBaseRate.textContent = `₹${Number(s.base_rate_per_kwh).toFixed(2)}/kWh`;
    resMultiplier.textContent = isPeak ? `Yes (${appliedMult.toFixed(1)}x)` : 'No (1.0x)';
    resFormula.textContent = `Returned by MySQL trigger trg_calculate_dynamic_bill (${Number(s.units_kwh).toFixed(2)} kWh)`;
    resTotalCost.textContent = formatINR(s.total_cost);

    showAlert(
      `Session #${s.session_id} completed! MySQL trigger calculated ${formatINR(s.total_cost)} (${isPeak ? 'Peak 1.5x' : 'Off-Peak 1.0x'}).`,
      'success'
    );

    await loadDashboard();
  } catch (err) {
    showAlert(err.message);
  }
});

function renderReceipts(data) {
  const sessions = data.completedSessions;
  receiptsCount.textContent = String(sessions.length);

  if (!sessions.length) {
    receiptsList.innerHTML = '<div class="sage-empty">No completed sessions yet.</div>';
    return;
  }

  receiptsList.innerHTML = sessions
    .map((s) => {
      const isPeak = Boolean(s.is_peak_hour);
      return `
        <div class="receipt-item">
          <div class="receipt-main">
            <div class="receipt-title">#${s.session_id} · ${escapeHtml(s.customer_name)} (${escapeHtml(s.plate_number)})</div>
            <div class="receipt-meta">${escapeHtml(s.station_name)} · ${Number(s.units_kwh).toFixed(1)} kWh · ${formatDateTime(s.slot_start)}</div>
          </div>
          <div class="receipt-right">
            <span class="receipt-cost tabular-num">${formatINR(s.total_cost)}</span>
            <span class="receipt-tag ${isPeak ? 'peak' : 'offpeak'}">${isPeak ? 'PEAK 1.5x' : 'OFF-PEAK 1.0x'}</span>
          </div>
        </div>
      `;
    })
    .join('');
}

// ============================================================================
// Viva SQL Query Runner (Q1 – Q10)
// ============================================================================

async function runVivaQuery(qid) {
  activeQueryId = Number(qid);
  queryPillGrid.querySelectorAll('.query-pill').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.qid) === activeQueryId);
  });

  try {
    const res = await fetch(`${API_BASE}/api/queries/${activeQueryId}`);
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to execute query');
    }

    sqlQueryIdLabel.textContent = `VIVA QUERY Q${data.id}`;
    sqlQueryTitle.textContent = data.title;
    sqlQueryDesc.textContent = data.description;
    sqlCodeBlock.textContent = data.sql;
    sqlRowCountBadge.textContent = `${data.rows.length} row${data.rows.length === 1 ? '' : 's'}`;

    renderQueryResultTable(data.rows);
  } catch (err) {
    sqlResultTableWrap.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

function renderQueryResultTable(rows) {
  if (!rows || rows.length === 0) {
    sqlResultTableWrap.innerHTML = '<div class="empty-state">Query returned 0 rows.</div>';
    return;
  }

  const columns = Object.keys(rows[0]);
  const thead = `<thead><tr>${columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>`;
  const tbody = `<tbody>${rows
    .map(
      (row) =>
        `<tr>${columns
          .map((col) => {
            let val = row[col];
            if (val === null || val === undefined) val = 'NULL';
            else if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(val)) {
              val = formatDateTime(val);
            }
            return `<td>${escapeHtml(val)}</td>`;
          })
          .join('')}</tr>`
    )
    .join('')}</tbody>`;

  sqlResultTableWrap.innerHTML = `<table class="sql-table">${thead}${tbody}</table>`;
}

queryPillGrid.addEventListener('click', (e) => {
  const btn = e.target.closest('.query-pill');
  if (!btn) return;
  runVivaQuery(btn.dataset.qid);
});

copySqlBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(sqlCodeBlock.textContent);
    copySqlBtn.textContent = 'Copied!';
    setTimeout(() => {
      copySqlBtn.textContent = 'Copy SQL';
    }, 1500);
  } catch {
    copySqlBtn.textContent = 'Copy failed';
  }
});

// ============================================================================
// Initialize App
// ============================================================================
setPresetTime(19, 30);
loadDashboard();
