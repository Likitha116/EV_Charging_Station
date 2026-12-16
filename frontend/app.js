const API_BASE = '';

let dashboardData = null;
let activeQueryId = 1;
let aiForecastData = null;
let lastRecommendKey = '';
let recommendDebounceTimer = null;
let bestRecommendedCharger = null;

let forecastChartInstance = null;
let congestionChartInstance = null;
let peakSplitChartInstance = null;
let costOptimizerChartInstance = null;
let copilotChartInstance = null;

// DOM Elements
const tabDashboard = document.getElementById('tabDashboard');
const tabSqlRunner = document.getElementById('tabSqlRunner');
const tabEntities = document.getElementById('tabEntities');
const tabAiSuite = document.getElementById('tabAiSuite');
const viewDashboard = document.getElementById('viewDashboard');
const viewSqlRunner = document.getElementById('viewSqlRunner');
const viewEntities = document.getElementById('viewEntities');
const viewAiSuite = document.getElementById('viewAiSuite');

const globalAlert = document.getElementById('globalAlert');
const globalAlertText = document.getElementById('globalAlertText');
const globalAlertClose = document.getElementById('globalAlertClose');

const kpiStations = document.getElementById('kpiStations');
const kpiChargers = document.getElementById('kpiChargers');
const kpiBookings = document.getElementById('kpiBookings');
const kpiRevenue = document.getElementById('kpiRevenue');

const availableCountBadge = document.getElementById('availableCountBadge');
const stationList = document.getElementById('stationList');
const customerCountBadge = document.getElementById('customerCountBadge');
const customerList = document.getElementById('customerList');
const activeBookingsBadge = document.getElementById('activeBookingsBadge');
const activeBookingsList = document.getElementById('activeBookingsList');

const bookingForm = document.getElementById('bookingForm');
const bookingVehicle = document.getElementById('bookingVehicle');
const bookingCharger = document.getElementById('bookingCharger');
const bookingSlotStart = document.getElementById('bookingSlotStart');
const presetOffPeak = document.getElementById('presetOffPeak');
const presetPeak = document.getElementById('presetPeak');
const slotPreviewBar = document.getElementById('slotPreviewBar');
const slotPreviewText = document.getElementById('slotPreviewText');
const bookingSubmitBtn = document.getElementById('bookingSubmitBtn');

const toggleRegisterBtn = document.getElementById('toggleRegisterBtn');
const cancelRegisterBtn = document.getElementById('cancelRegisterBtn');
const registerPanel = document.getElementById('registerPanel');
const submitRegisterBtn = document.getElementById('submitRegisterBtn');

const sessionForm = document.getElementById('sessionForm');
const sessionBooking = document.getElementById('sessionBooking');
const sessionUnits = document.getElementById('sessionUnits');
const sessionSubmitBtn = document.getElementById('sessionSubmitBtn');
const triggerResultBadge = document.getElementById('triggerResultBadge');
const resBaseRate = document.getElementById('resBaseRate');
const resMultiplier = document.getElementById('resMultiplier');
const resFormula = document.getElementById('resFormula');
const resTotalCost = document.getElementById('resTotalCost');
const receiptsCount = document.getElementById('receiptsCount');
const receiptsList = document.getElementById('receiptsList');

const queryPillGrid = document.getElementById('queryPillGrid');
const sqlQueryIdLabel = document.getElementById('sqlQueryIdLabel');
const sqlQueryTitle = document.getElementById('sqlQueryTitle');
const sqlQueryDesc = document.getElementById('sqlQueryDesc');
const sqlCodeBlock = document.getElementById('sqlCodeBlock');
const sqlRowCountBadge = document.getElementById('sqlRowCountBadge');
const sqlResultTableWrap = document.getElementById('sqlResultTableWrap');
const runSqlBtn = document.getElementById('runSqlBtn');
const copySqlBtn = document.getElementById('copySqlBtn');

// ============================================================================
// Helpers
// ============================================================================
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatINR(val) {
  return `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

function formatDateTime(val) {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
}

function showAlert(msg) {
  globalAlertText.textContent = msg;
  globalAlert.classList.remove('hidden');
}

function hideAlert() {
  globalAlert.classList.add('hidden');
}

globalAlertClose.addEventListener('click', hideAlert);

// ============================================================================
// View Switching
// ============================================================================
function switchView(view) {
  const isDash = view === 'dashboard';
  const isSql = view === 'sql-runner';
  const isEnt = view === 'entities';
  const isAi = view === 'ai-suite';
  tabDashboard.classList.toggle('active', isDash);
  tabSqlRunner.classList.toggle('active', isSql);
  if (tabEntities) tabEntities.classList.toggle('active', isEnt);
  if (tabAiSuite) tabAiSuite.classList.toggle('active', isAi);

  viewDashboard.classList.toggle('hidden', !isDash);
  const bottomGrid = document.querySelector('.bottom-three-grid');
  if (bottomGrid) bottomGrid.classList.toggle('hidden', !isDash);
  viewSqlRunner.classList.toggle('hidden', !isSql);
  if (viewEntities) viewEntities.classList.toggle('hidden', !isEnt);
  if (viewAiSuite) viewAiSuite.classList.toggle('hidden', !isAi);

  if (isSql) {
    runVivaQuery(activeQueryId || 1);
  }
  if (isAi) {
    if (dashboardData) {
      renderPeakSplitChart(computePeakSplitFromSessions(dashboardData.completedSessions || []));
    }
    loadAIForecast();
    renderCostOptimizerChart();
  }
}

tabDashboard.addEventListener('click', () => switchView('dashboard'));
tabSqlRunner.addEventListener('click', () => switchView('sql-runner'));
if (tabEntities) tabEntities.addEventListener('click', () => switchView('entities'));
if (tabAiSuite) tabAiSuite.addEventListener('click', () => switchView('ai-suite'));

// ============================================================================
// Fetch & Render Dashboard
// ============================================================================
async function fetchDashboard() {
  try {
    const res = await fetch(`${API_BASE}/api/dashboard`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to load dashboard');
    dashboardData = data;
    renderDashboard(data);
  } catch (err) {
    showAlert(err.message);
  }
}

function computePeakSplitFromSessions(sessions = []) {
  let peak_revenue = 0;
  let offpeak_revenue = 0;
  let peak_kwh = 0;
  let offpeak_kwh = 0;

  for (const s of sessions) {
    const cost = Number(s.total_cost || 0);
    const kwh = Number(s.units_kwh || 0);
    if (s.is_peak_hour) {
      peak_revenue += cost;
      peak_kwh += kwh;
    } else {
      offpeak_revenue += cost;
      offpeak_kwh += kwh;
    }
  }

  return {
    peak_revenue: Number(peak_revenue.toFixed(2)),
    offpeak_revenue: Number(offpeak_revenue.toFixed(2)),
    peak_kwh: Number(peak_kwh.toFixed(2)),
    offpeak_kwh: Number(offpeak_kwh.toFixed(2)),
    total_revenue: Number((peak_revenue + offpeak_revenue).toFixed(2))
  };
}

function renderDashboard(data) {
  renderKpis(data);
  renderStations(data);
  renderCustomers(data);
  renderActiveBookings(data);
  populateBookingDropdowns(data);
  populateSessionDropdown(data);
  renderReceipts(data);
  renderPeakSplitChart(computePeakSplitFromSessions(data.completedSessions || []));
  scheduleAIRecommendations(true);
  if (viewAiSuite && !viewAiSuite.classList.contains('hidden')) {
    renderCostOptimizerChart();
  }
}

function renderKpis(data) {
  const stations = data.stations || [];
  const points = data.chargingPoints || [];
  const bookings = data.activeBookings || [];
  const sessions = data.completedSessions || [];

  const available = points.filter((p) => p.status === 'Available').length;
  const totalRev = sessions.reduce((sum, s) => sum + Number(s.total_cost || 0), 0);

  kpiStations.textContent = stations.length;
  kpiChargers.textContent = `${available} / ${points.length}`;
  kpiBookings.textContent = bookings.length;
  kpiRevenue.textContent = formatINR(totalRev);
  availableCountBadge.textContent = `${available} Available`;
}

function renderStations(data) {
  const stations = data.stations || [];
  const points = data.chargingPoints || [];

  if (stations.length === 0) {
    stationList.innerHTML = '<div class="empty-state">No stations found.</div>';
    return;
  }

  stationList.innerHTML = stations
    .map((st) => {
      const stPoints = points.filter((p) => p.station_id === st.station_id);
      const chips = stPoints
        .map((cp) => {
          const statusClass =
            cp.status === 'Available'
              ? 'charger-available'
              : cp.status === 'Occupied'
              ? 'charger-occupied'
              : 'charger-maint';
          const clickable = cp.status === 'Available' ? 'data-select-charger="' + cp.station_id + '|' + cp.point_no + '"' : '';
          return `
            <button type="button" class="charger-chip ${statusClass}" ${clickable}>
              <span>P${cp.point_no} · ${cp.power_kw}kW</span>
              <span class="charger-status">${cp.status}</span>
            </button>
          `;
        })
        .join('');

      return `
        <div class="station-card">
          <div class="station-top">
            <div>
              <div class="station-name">${escapeHtml(st.station_name)}</div>
              <div class="station-loc">${escapeHtml(st.location)}</div>
            </div>
            <div style="text-align:right;">
              <span class="rate-pill">${formatINR(st.base_rate_per_kwh)}/kWh</span>
              <div style="font-size:0.7rem; color:#b45309; margin-top:4px; font-weight:600;">${Number(st.peak_multiplier || 1.5).toFixed(1)}x Peak · 18:00–22:00</div>
            </div>
          </div>
          <div class="charger-row">${chips}</div>
        </div>
      `;
    })
    .join('');

  stationList.querySelectorAll('[data-select-charger]').forEach((btn) => {
    btn.addEventListener('click', () => {
      bookingCharger.value = btn.getAttribute('data-select-charger');
      bookingCharger.focus();
    });
  });
}

function renderCustomers(data) {
  const vehicles = data.vehicles || [];
  customerCountBadge.textContent = vehicles.length;

  const footer = document.getElementById('customerSummaryFooter');
  if (footer) {
    const connectors = [...new Set(vehicles.map((v) => v.connector_type).filter(Boolean))];
    footer.innerHTML = `
      <span><strong>${vehicles.length}</strong> registered vehicle${vehicles.length === 1 ? '' : 's'}</span>
      <span>Connectors: <strong>${connectors.length ? connectors.join(', ') : '—'}</strong></span>
    `;
  }

  if (vehicles.length === 0) {
    customerList.innerHTML = '<div class="empty-state">No customers registered yet.</div>';
    return;
  }

  customerList.innerHTML = vehicles
    .map(
      (v) => `
      <div class="mini-item">
        <div>
          <div class="mini-item-title">
            ${escapeHtml(v.customer_name)}
            <span style="font-size:0.68rem; font-weight:600; background:#e6f2ea; color:#166534; padding:2px 6px; border-radius:999px; margin-left:4px;">${escapeHtml(v.connector_type)}</span>
          </div>
          <div class="mini-item-sub">${escapeHtml(v.model)} · ${escapeHtml(v.plate_number)}</div>
          <div class="mini-item-sub">${escapeHtml(v.city || 'Bengaluru')} ${v.pincode ? '· ' + escapeHtml(v.pincode) : ''} · ${Number(v.completed_sessions || 0)} sessions (${formatINR(v.total_spend || 0)})</div>
        </div>
        <button type="button" class="btn-mini" data-select-vehicle="${v.customer_id}|${escapeHtml(v.plate_number)}">Select</button>
      </div>
    `
    )
    .join('');

  customerList.querySelectorAll('[data-select-vehicle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      bookingVehicle.value = btn.getAttribute('data-select-vehicle');
      bookingVehicle.focus();
    });
  });
}

function renderActiveBookings(data) {
  const bookings = data.activeBookings || [];
  activeBookingsBadge.textContent = bookings.length;

  if (bookings.length === 0) {
    activeBookingsList.innerHTML = '<div class="empty-state">No active bookings yet. Book a slot above!</div>';
    return;
  }

  activeBookingsList.innerHTML = bookings
    .map(
      (b) => `
      <div class="mini-item">
        <div>
          <div class="mini-item-title">#${b.booking_id} · ${escapeHtml(b.customer_name)} (${escapeHtml(b.plate_number)})</div>
          <div class="mini-item-sub">${escapeHtml(b.station_name)} P${b.point_no} · ${formatDateTime(b.slot_start)} ${b.is_peak_slot ? '· Peak 1.5x' : '· Off-Peak'}</div>
        </div>
        <button type="button" class="btn-mini" data-bill-booking="${b.booking_id}">Bill</button>
      </div>
    `
    )
    .join('');

  activeBookingsList.querySelectorAll('[data-bill-booking]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sessionBooking.value = btn.getAttribute('data-bill-booking');
      sessionUnits.focus();
    });
  });
}

function populateBookingDropdowns(data) {
  const prevVehicle = bookingVehicle.value;
  if (!data.vehicles || data.vehicles.length === 0) {
    bookingVehicle.innerHTML = '<option value="">No registered customers — click + Register New</option>';
  } else {
    bookingVehicle.innerHTML = data.vehicles
      .map(
        (v) =>
          `<option value="${v.customer_id}|${escapeHtml(v.plate_number)}">${escapeHtml(v.customer_name)} — ${escapeHtml(v.model)} (${escapeHtml(v.plate_number)})</option>`
      )
      .join('');
    if (prevVehicle && [...bookingVehicle.options].some((o) => o.value === prevVehicle)) {
      bookingVehicle.value = prevVehicle;
    }
  }

  const prevCharger = bookingCharger.value;
  bookingCharger.innerHTML = (data.chargingPoints || [])
    .map((cp) => {
      const disabled = cp.status === 'Maintenance' ? 'disabled' : '';
      return `<option value="${cp.station_id}|${cp.point_no}" ${disabled}>${escapeHtml(cp.station_name)} — Point #${cp.point_no} (${cp.power_kw}kW · ${cp.status})</option>`;
    })
    .join('');
  if (prevCharger && [...bookingCharger.options].some((o) => o.value === prevCharger)) {
    bookingCharger.value = prevCharger;
  }
}

function populateSessionDropdown(data) {
  const bookings = data.activeBookings || [];
  if (bookings.length === 0) {
    sessionBooking.innerHTML = '<option value="">No active bookings — book a slot first</option>';
    return;
  }
  sessionBooking.innerHTML = bookings
    .map(
      (b) =>
        `<option value="${b.booking_id}">#${b.booking_id} · ${escapeHtml(b.customer_name)} (${escapeHtml(b.station_name)} P${b.point_no})</option>`
    )
    .join('');
}

function renderReceipts(data) {
  const sessions = data.completedSessions || [];
  receiptsCount.textContent = sessions.length;

  if (sessions.length === 0) {
    receiptsList.innerHTML = '<div class="sage-empty">No completed sessions yet.</div>';
    return;
  }

  receiptsList.innerHTML = sessions
    .map(
      (s) => `
      <div class="receipt-item">
        <div class="receipt-left">
          <div class="receipt-name">${escapeHtml(s.customer_name)} · ${escapeHtml(s.plate_number)}</div>
          <div class="receipt-meta">${escapeHtml(s.station_name)} · ${s.units_kwh} kWh · ${s.is_peak_hour ? 'Peak 1.5x' : 'Off-Peak 1.0x'}</div>
        </div>
        <div class="receipt-amount tabular-num">${formatINR(s.total_cost)}</div>
      </div>
    `
    )
    .join('');
}

// ============================================================================
// Booking Form & Presets
// ============================================================================
function setPresetTime(hour, minute) {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(hour).padStart(2, '0');
  const min = String(minute).padStart(2, '0');
  bookingSlotStart.value = `${yyyy}-${mm}-${dd}T${hh}:${min}`;
  updateSlotPreview();
}

function updateSlotPreview() {
  const val = bookingSlotStart.value;
  if (!val) return;
  const hour = new Date(val).getHours();
  const isPeak = hour >= 18 && hour < 22;
  slotPreviewBar.classList.toggle('is-peak', isPeak);
  slotPreviewText.textContent = isPeak
    ? 'Peak Window (18:00–22:00) · 1.5x multiplier applies'
    : 'Off-Peak Window · Standard 1.0x rate applies';
}

presetOffPeak.addEventListener('click', () => setPresetTime(10, 30));
presetPeak.addEventListener('click', () => setPresetTime(19, 30));
bookingSlotStart.addEventListener('change', updateSlotPreview);

bookingForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAlert();

  if (!bookingVehicle.value || !bookingCharger.value) {
    showAlert('Please select a customer vehicle and a charging point.');
    return;
  }

  const [customer_id, plate_number] = bookingVehicle.value.split('|');
  const [station_id, point_no] = bookingCharger.value.split('|');

  bookingSubmitBtn.disabled = true;
  bookingSubmitBtn.textContent = 'Booking...';

  try {
    const res = await fetch(`${API_BASE}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_id: Number(customer_id),
        plate_number,
        station_id: Number(station_id),
        point_no: Number(point_no),
        slot_start: bookingSlotStart.value
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Booking failed');
    await fetchDashboard();
    await refreshAIAnalytics();
  } catch (err) {
    showAlert(err.message);
  } finally {
    bookingSubmitBtn.disabled = false;
    bookingSubmitBtn.textContent = 'Confirm Slot Booking';
  }
});

// ============================================================================
// Inline Customer & Vehicle Registration
// ============================================================================
toggleRegisterBtn.addEventListener('click', () => {
  registerPanel.classList.toggle('hidden');
});

cancelRegisterBtn.addEventListener('click', () => {
  registerPanel.classList.add('hidden');
});

submitRegisterBtn.addEventListener('click', async () => {
  hideAlert();
  const name = document.getElementById('regName').value.trim();
  const phone = document.getElementById('regPhone').value.trim();
  const email = document.getElementById('regEmail').value.trim();
  const city = document.getElementById('regCity').value.trim();
  const pincode = document.getElementById('regPincode').value.trim();
  const plate_number = document.getElementById('regPlate').value.trim();
  const model = document.getElementById('regModel').value.trim();
  const connector_type = document.getElementById('regConnector').value;

  if (!name || !phone || !plate_number || !model) {
    showAlert('Please fill in Name, Phone, Plate Number, and Car Model.');
    return;
  }

  submitRegisterBtn.disabled = true;
  submitRegisterBtn.textContent = 'Saving...';

  try {
    const res = await fetch(`${API_BASE}/api/customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, phone, email, city, pincode, plate_number, model, connector_type })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Registration failed');

    registerPanel.classList.add('hidden');
    ['regName', 'regPhone', 'regEmail', 'regCity', 'regPincode', 'regBattery', 'regPlate', 'regModel'].forEach((id) => {
      document.getElementById(id).value = '';
    });

    await fetchDashboard();
    bookingVehicle.value = `${data.customer_id}|${data.plate_number}`;
    await refreshAIAnalytics();
  } catch (err) {
    showAlert(err.message);
  } finally {
    submitRegisterBtn.disabled = false;
    submitRegisterBtn.textContent = 'Save & Select Customer';
  }
});

// ============================================================================
// Complete Session & Billing
// ============================================================================
document.querySelectorAll('.unit-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    sessionUnits.value = chip.dataset.units;
  });
});

sessionForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAlert();

  if (!sessionBooking.value) {
    showAlert('Please book a slot first, then select it here.');
    return;
  }

  sessionSubmitBtn.disabled = true;
  sessionSubmitBtn.textContent = 'Calculating...';

  try {
    const res = await fetch(`${API_BASE}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        booking_id: Number(sessionBooking.value),
        units_kwh: Number(sessionUnits.value)
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to complete session');

    const s = data.session;
    triggerResultBadge.textContent = s.is_peak_hour ? 'PEAK 1.5x' : 'OFF-PEAK';
    resBaseRate.textContent = `${formatINR(s.base_rate_per_kwh)}/kWh`;
    resMultiplier.textContent = s.is_peak_hour ? `${s.peak_multiplier}x` : '1.0x';
    resFormula.textContent = `${s.units_kwh} kWh × ${formatINR(s.base_rate_per_kwh)} × ${s.is_peak_hour ? s.peak_multiplier : '1.0'}x`;
    resTotalCost.textContent = formatINR(s.total_cost);

    await fetchDashboard();
    await refreshAIAnalytics();
  } catch (err) {
    showAlert(err.message);
  } finally {
    sessionSubmitBtn.disabled = false;
    sessionSubmitBtn.textContent = 'Complete Session & Calculate Bill';
  }
});

// ============================================================================
// SQL Query Runner
// ============================================================================
async function runVivaQuery(qid) {
  activeQueryId = Number(qid);
  queryPillGrid.querySelectorAll('.query-pill').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.qid) === activeQueryId);
  });

  try {
    const res = await fetch(`${API_BASE}/api/queries/${activeQueryId}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to execute query');

    sqlQueryIdLabel.textContent = `QUERY Q${data.id}`;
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

runSqlBtn.addEventListener('click', () => runVivaQuery(activeQueryId || 1));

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
// AI Smart Charger Match (#viewDashboard)
// ============================================================================
const aiTargetKwh = document.getElementById('aiTargetKwh');
const aiMatchBody = document.getElementById('aiMatchBody');
const aiMatchFooter = document.getElementById('aiMatchFooter');
const aiMatchTip = document.getElementById('aiMatchTip');
const applyBestChargerBtn = document.getElementById('applyBestChargerBtn');

function scheduleAIRecommendations(force = false) {
  clearTimeout(recommendDebounceTimer);
  recommendDebounceTimer = setTimeout(() => {
    loadAIRecommendations(force);
  }, 260);
}

async function loadAIRecommendations(force = false) {
  if (!aiMatchBody || !bookingVehicle || !bookingSlotStart) return;

  const vehVal = bookingVehicle.value;
  const slotVal = bookingSlotStart.value;
  const targetKwh = Number(aiTargetKwh?.value || 40);

  if (!vehVal || !vehVal.includes('|') || !slotVal || !Number.isFinite(targetKwh) || targetKwh <= 0) {
    aiMatchBody.innerHTML = '<div class="ai-match-status">Select a customer vehicle, valid slot time, and target kWh.</div>';
    if (aiMatchFooter) aiMatchFooter.classList.add('hidden');
    bestRecommendedCharger = null;
    return;
  }

  const requestKey = `${vehVal}|${slotVal}|${targetKwh}`;
  if (!force && requestKey === lastRecommendKey) return;
  lastRecommendKey = requestKey;

  const [customer_id, plate_number] = vehVal.split('|');
  aiMatchBody.innerHTML = '<div class="ai-match-status">Analyzing compatible chargers and peak pricing...</div>';
  if (aiMatchFooter) aiMatchFooter.classList.add('hidden');

  try {
    const res = await fetch(`${API_BASE}/api/ai/recommend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_id: Number(customer_id),
        plate_number,
        slot_start: slotVal,
        target_kwh: targetKwh
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to load AI charger recommendations');

    const recs = data.rankedRecommendations || [];
    if (recs.length === 0) {
      bestRecommendedCharger = null;
      aiMatchBody.innerHTML = `<div class="ai-match-status">${escapeHtml(data.noCompatibleMessage || `No compatible ${data.vehicleConnector || ''} charger is currently available.`)}</div>`;
      if (aiMatchFooter) aiMatchFooter.classList.add('hidden');
      return;
    }

    const best = recs[0];
    bestRecommendedCharger = best;

    const altsHtml =
      recs.length > 1
        ? `<div class="ai-runner-ups">${recs
            .slice(1)
            .map(
              (r) =>
                `<span class="ai-alt-chip">#${r.point_no} ${escapeHtml(r.station_name)} (${r.power_kw}kW · ${formatINR(r.estimated_cost)} · ${r.match_score}%)</span>`
            )
            .join('')}</div>`
        : '';

    aiMatchBody.innerHTML = `
      <div class="ai-match-best">
        <div class="ai-match-best-left">
          <div class="ai-match-station">${escapeHtml(best.station_name)} · Point #${best.point_no}</div>
          <div class="ai-match-meta">${best.power_kw} kW (${escapeHtml(best.connector_type)}) · ~${best.estimated_duration_mins} mins · Est. <strong>${formatINR(best.estimated_cost)}</strong></div>
        </div>
        <div class="ai-match-best-right">
          <span class="ai-score-pill">${best.match_score}% Match</span>
          <span class="ai-reason-badge">${escapeHtml(best.reason_badge)}</span>
        </div>
      </div>
      ${altsHtml}
    `;

    if (aiMatchTip && aiMatchFooter) {
      aiMatchTip.textContent = data.savingsTip || '';
      aiMatchFooter.classList.remove('hidden');
    }
    if (data.peakVsOffPeakSplit) {
      renderPeakSplitChart(data.peakVsOffPeakSplit);
    }
  } catch (err) {
    bestRecommendedCharger = null;
    aiMatchBody.innerHTML = `<div class="ai-match-status">${escapeHtml(err.message)}</div>`;
    if (aiMatchFooter) aiMatchFooter.classList.add('hidden');
  }
}

if (bookingVehicle) {
  bookingVehicle.addEventListener('change', () => scheduleAIRecommendations(false));
}
if (bookingSlotStart) {
  bookingSlotStart.addEventListener('change', () => scheduleAIRecommendations(false));
}
if (presetOffPeak) {
  presetOffPeak.addEventListener('click', () => scheduleAIRecommendations(false));
}
if (presetPeak) {
  presetPeak.addEventListener('click', () => scheduleAIRecommendations(false));
}
if (aiTargetKwh) {
  aiTargetKwh.addEventListener('input', () => scheduleAIRecommendations(false));
}
if (applyBestChargerBtn) {
  applyBestChargerBtn.addEventListener('click', () => {
    if (!bestRecommendedCharger || !bookingCharger) return;
    const optionVal = `${bestRecommendedCharger.station_id}|${bestRecommendedCharger.point_no}`;
    if ([...bookingCharger.options].some((o) => o.value === optionVal)) {
      bookingCharger.value = optionVal;
      bookingCharger.dispatchEvent(new Event('change'));
      bookingCharger.focus();
    } else {
      showAlert('Recommended charger is not selectable in the dropdown right now.');
    }
  });
}

// ============================================================================
// AI Insights & Analytics View (#viewAiSuite)
// ============================================================================
const copilotForm = document.getElementById('copilotForm');
const copilotQuestionInput = document.getElementById('copilotQuestionInput');
const copilotAskBtn = document.getElementById('copilotAskBtn');
const copilotLoading = document.getElementById('copilotLoading');
const copilotError = document.getElementById('copilotError');
const copilotResultsGrid = document.getElementById('copilotResultsGrid');
const copilotAnswerText = document.getElementById('copilotAnswerText');
const copilotPipelineCode = document.getElementById('copilotPipelineCode');
const copilotChartWrap = document.getElementById('copilotChartWrap');
const copilotEmptyState = document.getElementById('copilotEmptyState');
const copilotSourceBadge = document.getElementById('copilotSourceBadge');
const forecastSourceBadge = document.getElementById('forecastSourceBadge');

const costTargetSlider = document.getElementById('costTargetSlider');
const costSliderValue = document.getElementById('costSliderValue');
const costSliderBadge = document.getElementById('costSliderBadge');
const costSavingsSummary = document.getElementById('costSavingsSummary');

const peakSurgeZonePlugin = {
  id: 'peakSurgeZone',
  beforeDatasetsDraw(chart) {
    const { ctx, chartArea, scales } = chart;
    if (!chartArea || !scales.x) return;
    const xStart = scales.x.getPixelForValue(17.5);
    const xEnd = scales.x.getPixelForValue(21.5);
    if (!Number.isFinite(xStart) || !Number.isFinite(xEnd)) return;

    ctx.save();
    ctx.fillStyle = 'rgba(217, 119, 6, 0.11)';
    ctx.fillRect(xStart, chartArea.top, xEnd - xStart, chartArea.bottom - chartArea.top);
    ctx.fillStyle = '#b45309';
    ctx.font = '600 10px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('PEAK SURGE (18–22h)', xStart + 6, chartArea.top + 14);
    ctx.restore();
  }
};

async function loadAIForecast() {
  try {
    const res = await fetch(`${API_BASE}/api/ai/forecast`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to load AI forecast');

    aiForecastData = data;
    if (forecastSourceBadge) {
      forecastSourceBadge.textContent =
        data.aiSource === 'gemini-2.5-flash' ? 'Gemini 2.5 Flash · 18–22h Peak' : 'Telemetry Model · 18–22h Peak';
    }
    if (copilotSourceBadge) {
      copilotSourceBadge.textContent = data.geminiConfigured ? 'Gemini 2.5 Flash' : 'Deterministic Mode (Set GEMINI_API_KEY)';
    }

    renderForecastChart(data);
    renderForecastBanner(data);
    renderStationCongestionChart(data);
    renderPeakSplitChart(data.peakVsOffPeakSplit);
  } catch (err) {
    const banner = document.getElementById('intelBestRationale');
    if (banner) banner.textContent = err.message;
  }
}

function renderForecastBanner(data) {
  const bestWinEl = document.getElementById('intelBestWindow');
  const bestRatEl = document.getElementById('intelBestRationale');
  const quietStEl = document.getElementById('intelQuietStation');
  const quietSumEl = document.getElementById('intelQuietSummary');

  if (bestWinEl) bestWinEl.textContent = data.bestOffPeakWindow?.window || '10:00–16:00';
  if (bestRatEl) bestRatEl.textContent = data.bestOffPeakWindow?.rationale || '—';
  if (quietStEl) quietStEl.textContent = data.leastCrowdedStation?.station_name || '—';
  if (quietSumEl) quietSumEl.textContent = data.leastCrowdedStation?.availability_summary || '—';
}

function renderForecastChart(data) {
  if (typeof Chart === 'undefined') return;
  const canvas = document.getElementById('forecastChart');
  if (!canvas) return;

  if (forecastChartInstance) {
    forecastChartInstance.destroy();
  }

  const series = data.hourlySeries || [];
  forecastChartInstance = new Chart(canvas.getContext('2d'), {
    type: 'line',
    plugins: [peakSurgeZonePlugin],
    data: {
      labels: series.map((h) => h.hour_label),
      datasets: [
        {
          label: 'Actual Bookings',
          data: series.map((h) => h.actual_bookings),
          yAxisID: 'yBookings',
          borderColor: '#181a18',
          backgroundColor: 'rgba(24, 26, 24, 0.08)',
          fill: true,
          tension: 0.3,
          borderWidth: 2,
          pointRadius: 3
        },
        {
          label: 'AI Predicted Grid Load (%)',
          data: series.map((h) => h.predicted_load_pct),
          yAxisID: 'yLoad',
          borderColor: '#6E806F',
          backgroundColor: 'rgba(110, 128, 111, 0.16)',
          fill: true,
          tension: 0.35,
          borderWidth: 2.5,
          pointRadius: 2
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'bottom',
          labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Plus Jakarta Sans', size: 11 } }
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { maxTicksLimit: 8, color: '#5f665f', font: { size: 10 } }
        },
        yBookings: {
          type: 'linear',
          position: 'left',
          beginAtZero: true,
          suggestedMax: 4,
          ticks: { stepSize: 1, color: '#181a18', font: { size: 10 } },
          title: { display: true, text: 'Bookings', font: { size: 10 } }
        },
        yLoad: {
          type: 'linear',
          position: 'right',
          min: 0,
          max: 100,
          grid: { drawOnChartArea: false },
          ticks: { color: '#6E806F', font: { size: 10 }, callback: (v) => `${v}%` },
          title: { display: true, text: 'Load %', font: { size: 10 } }
        }
      }
    }
  });
}

function renderStationCongestionChart(data) {
  if (typeof Chart === 'undefined') return;
  const canvas = document.getElementById('stationCongestionChart');
  const badge = document.getElementById('stationCountAiBadge');
  const strip = document.getElementById('stationMiniStrip');
  if (!canvas) return;

  const metrics = data.stationMetrics || [];
  if (badge) badge.textContent = `${metrics.length} Stations`;

  if (congestionChartInstance) {
    congestionChartInstance.destroy();
  }

  congestionChartInstance = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: metrics.map((s) => s.station_name.replace(' FastCharge', '').replace(' Tech Park', '').replace(' SuperCharge', '').replace(' Express Grid', '')),
      datasets: [
        {
          label: 'Total kWh Dispensed',
          data: metrics.map((s) => s.total_kwh),
          yAxisID: 'yEnergy',
          backgroundColor: '#6E806F',
          borderRadius: 6
        },
        {
          label: 'Congestion Score (%)',
          data: metrics.map((s) => s.congestion_score),
          yAxisID: 'yCongestion',
          backgroundColor: '#d97706',
          borderRadius: 6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'bottom',
          labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Plus Jakarta Sans', size: 11 } }
        },
        tooltip: {
          callbacks: {
            afterBody: (items) => {
              const idx = items[0]?.dataIndex;
              const st = metrics[idx];
              return st ? `Revenue: ${formatINR(st.total_revenue)} · Free: ${st.available_points}/${st.total_points}` : '';
            }
          }
        }
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#5f665f', font: { size: 10 } } },
        yEnergy: {
          type: 'linear',
          position: 'left',
          beginAtZero: true,
          ticks: { color: '#6E806F', font: { size: 10 } },
          title: { display: true, text: 'kWh', font: { size: 10 } }
        },
        yCongestion: {
          type: 'linear',
          position: 'right',
          min: 0,
          max: 100,
          grid: { drawOnChartArea: false },
          ticks: { color: '#d97706', font: { size: 10 }, callback: (v) => `${v}%` },
          title: { display: true, text: 'Score %', font: { size: 10 } }
        }
      }
    }
  });

  if (strip) {
    strip.innerHTML = metrics
      .map(
        (s) => `
        <div class="station-mini-tile">
          <div class="sm-name">${escapeHtml(s.station_name)}</div>
          <div class="sm-meta tabular-num">${s.total_kwh} kWh · ${formatINR(s.total_revenue)}</div>
          <div class="sm-meta tabular-num">Congestion: ${s.congestion_score}%</div>
        </div>
      `
      )
      .join('');
  }
}

function renderPeakSplitChart(split) {
  if (!split) return;
  const totalEl = document.getElementById('splitTotalRevenue');
  const peakRevEl = document.getElementById('splitPeakRevenue');
  const offRevEl = document.getElementById('splitOffPeakRevenue');
  const peakKwhEl = document.getElementById('splitPeakKwh');
  const offKwhEl = document.getElementById('splitOffPeakKwh');

  if (totalEl) totalEl.textContent = formatINR(split.total_revenue);
  if (peakRevEl) peakRevEl.textContent = formatINR(split.peak_revenue);
  if (offRevEl) offRevEl.textContent = formatINR(split.offpeak_revenue);
  if (peakKwhEl) peakKwhEl.textContent = `${Number(split.peak_kwh || 0).toFixed(1)} kWh`;
  if (offKwhEl) offKwhEl.textContent = `${Number(split.offpeak_kwh || 0).toFixed(1)} kWh`;

  if (typeof Chart === 'undefined') return;
  const canvas = document.getElementById('peakSplitChart');
  if (!canvas) return;

  if (peakSplitChartInstance) {
    peakSplitChartInstance.destroy();
  }

  peakSplitChartInstance = new Chart(canvas.getContext('2d'), {
    type: 'doughnut',
    data: {
      labels: ['Peak Revenue (1.5x)', 'Off-Peak Revenue (1.0x)'],
      datasets: [
        {
          data: [split.peak_revenue || 0, split.offpeak_revenue || 0],
          backgroundColor: ['#d97706', '#6E806F'],
          borderWidth: 0
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '70%',
      plugins: {
        legend: {
          position: 'bottom',
          labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Plus Jakarta Sans', size: 11 } }
        }
      }
    }
  });
}

function renderCostOptimizerChart() {
  const stations = dashboardData?.stations || [];
  const kwh = Number(costTargetSlider?.value || 40);

  if (costSliderValue) costSliderValue.textContent = `${kwh} kWh`;
  if (costSliderBadge) costSliderBadge.textContent = `${kwh} kWh`;
  if (!stations.length) return;

  const offPeakCosts = stations.map((s) => Number((kwh * Number(s.base_rate_per_kwh || 14)).toFixed(2)));
  const peakCosts = stations.map((s) =>
    Number((kwh * Number(s.base_rate_per_kwh || 14) * Number(s.peak_multiplier || 1.5)).toFixed(2))
  );

  const cheapestIdx = offPeakCosts.indexOf(Math.min(...offPeakCosts));
  const avgSavings =
    offPeakCosts.reduce((sum, val, i) => sum + (peakCosts[i] - val), 0) / offPeakCosts.length;
  if (costSavingsSummary && stations[cheapestIdx]) {
    costSavingsSummary.textContent = `Lowest Off-Peak: ${stations[cheapestIdx].station_name} (${formatINR(offPeakCosts[cheapestIdx])}) · Avg Peak Penalty Saved: ${formatINR(avgSavings)}`;
  }

  if (typeof Chart === 'undefined') return;
  const canvas = document.getElementById('costOptimizerChart');
  if (!canvas) return;

  if (costOptimizerChartInstance) {
    costOptimizerChartInstance.destroy();
  }

  costOptimizerChartInstance = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: stations.map((s) => s.station_name.replace(' FastCharge', '').replace(' Tech Park', '').replace(' SuperCharge', '').replace(' Express Grid', '')),
      datasets: [
        {
          label: 'Off-Peak Bill (1.0x)',
          data: offPeakCosts,
          backgroundColor: '#6E806F',
          borderRadius: 6
        },
        {
          label: 'Peak Bill (1.5x)',
          data: peakCosts,
          backgroundColor: '#d97706',
          borderRadius: 6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'bottom',
          labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Plus Jakarta Sans', size: 11 } }
        },
        tooltip: {
          callbacks: {
            label: (ctxItem) => `${ctxItem.dataset.label}: ${formatINR(ctxItem.parsed.y)}`
          }
        }
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#5f665f', font: { size: 10 } } },
        y: {
          beginAtZero: true,
          ticks: { color: '#5f665f', font: { size: 10 }, callback: (v) => `₹${v}` }
        }
      }
    }
  });
}

if (costTargetSlider) {
  costTargetSlider.addEventListener('input', renderCostOptimizerChart);
}

// ============================================================================
// Ask VoltGrid Copilot
// ============================================================================
async function runCopilotQuery(question) {
  const cleanQ = String(question || '').trim();
  if (!cleanQ) return;

  if (copilotError) copilotError.classList.add('hidden');
  if (copilotLoading) copilotLoading.classList.remove('hidden');
  if (copilotAskBtn) copilotAskBtn.disabled = true;

  try {
    const res = await fetch(`${API_BASE}/api/ai/copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: cleanQ })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Copilot request failed');

    if (copilotResultsGrid) copilotResultsGrid.classList.remove('hidden');
    if (copilotAnswerText) copilotAnswerText.textContent = data.answer || '';
    if (copilotPipelineCode) copilotPipelineCode.textContent = data.pipeline_preview || '';
    if (copilotSourceBadge) {
      copilotSourceBadge.textContent =
        data.aiSource === 'gemini-2.5-flash' ? 'Gemini 2.5 Flash' : 'Deterministic Pipeline';
    }

    renderCopilotChart(data);
  } catch (err) {
    if (copilotError) {
      copilotError.textContent = err.message;
      copilotError.classList.remove('hidden');
    }
  } finally {
    if (copilotLoading) copilotLoading.classList.add('hidden');
    if (copilotAskBtn) copilotAskBtn.disabled = false;
  }
}

function renderCopilotChart(data) {
  const labels = data.labels || [];
  const values = data.values || [];
  const rows = data.rows || [];

  if (copilotChartInstance) {
    copilotChartInstance.destroy();
    copilotChartInstance = null;
  }

  if (!rows.length || !labels.length) {
    if (copilotChartWrap) copilotChartWrap.classList.add('hidden');
    if (copilotEmptyState) copilotEmptyState.classList.remove('hidden');
    return;
  }

  if (copilotChartWrap) copilotChartWrap.classList.remove('hidden');
  if (copilotEmptyState) copilotEmptyState.classList.add('hidden');

  if (typeof Chart === 'undefined') return;
  const canvas = document.getElementById('copilotChart');
  if (!canvas) return;

  const chartType = ['bar', 'doughnut', 'line'].includes(data.chart_type) ? data.chart_type : 'bar';
  const palette = ['#6E806F', '#d97706', '#181a18', '#8FA691', '#4c594d', '#b45309'];

  copilotChartInstance = new Chart(canvas.getContext('2d'), {
    type: chartType,
    data: {
      labels,
      datasets: [
        {
          label: data.dataset_label || 'Value',
          data: values,
          backgroundColor: chartType === 'doughnut' ? palette : chartType === 'line' ? 'rgba(110, 128, 111, 0.16)' : '#6E806F',
          borderColor: chartType === 'line' ? '#6E806F' : '#FFFFFF',
          borderWidth: chartType === 'doughnut' ? 2 : 2,
          fill: chartType === 'line',
          tension: 0.3,
          borderRadius: chartType === 'bar' ? 8 : 0
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: chartType === 'doughnut',
          position: 'bottom'
        }
      },
      scales:
        chartType === 'doughnut'
          ? {}
          : {
              x: { grid: { display: false }, ticks: { color: '#5f665f', font: { size: 11 } } },
              y: { beginAtZero: true, ticks: { color: '#5f665f', font: { size: 11 } } }
            }
    }
  });
}

if (copilotForm) {
  copilotForm.addEventListener('submit', (e) => {
    e.preventDefault();
    runCopilotQuery(copilotQuestionInput?.value);
  });
}

document.querySelectorAll('.prompt-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    const q = btn.getAttribute('data-question') || btn.textContent;
    if (copilotQuestionInput) copilotQuestionInput.value = q;
    runCopilotQuery(q);
  });
});

async function refreshAIAnalytics() {
  scheduleAIRecommendations(true);
  if (viewAiSuite && !viewAiSuite.classList.contains('hidden')) {
    await loadAIForecast();
    renderCostOptimizerChart();
  }
}

// ============================================================================
// Initialize
// ============================================================================
setPresetTime(19, 30);
fetchDashboard();
