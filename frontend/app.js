const API_BASE = '';

let dashboardData = null;
let activeQueryId = 1;

// DOM Elements
const tabDashboard = document.getElementById('tabDashboard');
const tabSqlRunner = document.getElementById('tabSqlRunner');
const tabEntities = document.getElementById('tabEntities');
const viewDashboard = document.getElementById('viewDashboard');
const viewSqlRunner = document.getElementById('viewSqlRunner');
const viewEntities = document.getElementById('viewEntities');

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
  return `₹${Number(val || 0).toFixed(2)}`;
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
  tabDashboard.classList.toggle('active', isDash);
  tabSqlRunner.classList.toggle('active', isSql);
  if (tabEntities) tabEntities.classList.toggle('active', isEnt);

  viewDashboard.classList.toggle('hidden', !isDash);
  const bottomGrid = document.querySelector('.bottom-three-grid');
  if (bottomGrid) bottomGrid.classList.toggle('hidden', !isDash);
  viewSqlRunner.classList.toggle('hidden', !isSql);
  if (viewEntities) viewEntities.classList.toggle('hidden', !isEnt);

  if (isSql) {
    runVivaQuery(activeQueryId || 1);
  }
}

tabDashboard.addEventListener('click', () => switchView('dashboard'));
tabSqlRunner.addEventListener('click', () => switchView('sql-runner'));
if (tabEntities) tabEntities.addEventListener('click', () => switchView('entities'));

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

function renderDashboard(data) {
  renderKpis(data);
  renderStations(data);
  renderCustomers(data);
  renderActiveBookings(data);
  populateBookingDropdowns(data);
  populateSessionDropdown(data);
  renderReceipts(data);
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
// Initialize
// ============================================================================
setPresetTime(19, 30);
fetchDashboard();
