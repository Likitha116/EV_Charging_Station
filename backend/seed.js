const mongoose = require('mongoose');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/ev_simple_nosql';

// 1. CUSTOMER Collection (Embeds Weak Entity VEHICLE as sub-document array)
const vehicleSubSchema = new mongoose.Schema(
  {
    plate_number: { type: String, required: true, uppercase: true },
    model: { type: String, required: true },
    connector_type: { type: String, enum: ['CCS2', 'Type2', 'CHAdeMO'], default: 'CCS2' }
  },
  { _id: false }
);

const customerSchema = new mongoose.Schema({
  customer_id: { type: Number, unique: true, required: true },
  name: { type: String, required: true },
  email: { type: String, unique: true, required: true },
  phone: String,
  address: {
    city: String,
    pincode: String
  },
  vehicles: [vehicleSubSchema]
});

// 2. CHARGING_STATION Collection (Embeds Weak Entity CHARGING_POINT)
const chargingPointSubSchema = new mongoose.Schema(
  {
    point_no: { type: Number, required: true },
    power_kw: { type: Number, required: true },
    status: { type: String, enum: ['Available', 'Occupied', 'Maintenance'], default: 'Available' }
  },
  { _id: false }
);

const stationSchema = new mongoose.Schema({
  station_id: { type: Number, unique: true, required: true },
  station_name: { type: String, required: true },
  location: { type: String, required: true },
  base_rate_per_kwh: { type: Number, required: true },
  peak_multiplier: { type: Number, default: 1.5 },
  charging_points: [chargingPointSubSchema]
});

// 3. BOOKING Collection
const bookingSchema = new mongoose.Schema({
  booking_id: { type: Number, unique: true, required: true },
  customer_id: { type: Number, required: true },
  plate_number: { type: String, required: true },
  station_id: { type: Number, required: true },
  point_no: { type: Number, required: true },
  slot_start: { type: Date, required: true },
  status: { type: String, enum: ['Booked', 'Completed'], default: 'Booked' }
});

// 4. CHARGING_SESSION Collection + Pre-Save Hook (Replaces MySQL Trigger)
const sessionSchema = new mongoose.Schema({
  session_id: { type: Number, unique: true, required: true },
  booking_id: { type: Number, unique: true, required: true },
  units_kwh: { type: Number, required: true },
  is_peak_hour: { type: Boolean, default: false },
  total_cost: { type: Number, default: 0 }
});

sessionSchema.pre('save', async function () {
  const booking = await Booking.findOne({ booking_id: this.booking_id });
  if (!booking) throw new Error('Booking not found');
  const station = await Station.findOne({ station_id: booking.station_id });
  if (!station) throw new Error('Charging station not found');

  const hour = new Date(booking.slot_start).getHours();
  if (hour >= 18 && hour < 22) {
    this.is_peak_hour = true;
    this.total_cost = Number((this.units_kwh * station.base_rate_per_kwh * station.peak_multiplier).toFixed(2));
  } else {
    this.is_peak_hour = false;
    this.total_cost = Number((this.units_kwh * station.base_rate_per_kwh).toFixed(2));
  }

  await Booking.updateOne({ booking_id: this.booking_id }, { $set: { status: 'Completed' } });
});

const Customer = mongoose.models.Customer || mongoose.model('Customer', customerSchema);
const Station = mongoose.models.Station || mongoose.model('Station', stationSchema);
const Booking = mongoose.models.Booking || mongoose.model('Booking', bookingSchema);
const Session = mongoose.models.Session || mongoose.model('Session', sessionSchema);

async function seedDatabase(forceReset = false) {
  if (forceReset) {
    await Promise.all([
      Customer.deleteMany({}),
      Station.deleteMany({}),
      Booking.deleteMany({}),
      Session.deleteMany({})
    ]);
  }

  const existingStations = await Station.countDocuments();
  if (existingStations > 0 && !forceReset) return;

  await Customer.insertMany([
    {
      customer_id: 1,
      name: 'Aarav Mehta',
      email: 'aarav.mehta@example.com',
      phone: '9845011223',
      address: { city: 'Bengaluru', pincode: '560038' },
      vehicles: [{ plate_number: 'KA-01-EV-4021', model: 'Tata Nexon EV Max', connector_type: 'CCS2' }]
    },
    {
      customer_id: 2,
      name: 'Diya Sharma',
      email: 'diya.sharma@example.com',
      phone: '9880223344',
      address: { city: 'Bengaluru', pincode: '560034' },
      vehicles: [{ plate_number: 'KA-03-EV-8812', model: 'MG ZS EV', connector_type: 'CCS2' }]
    },
    {
      customer_id: 3,
      name: 'Rohan Nair',
      email: 'rohan.nair@example.com',
      phone: '9900112255',
      address: { city: 'Bengaluru', pincode: '560066' },
      vehicles: [{ plate_number: 'KA-05-EV-1940', model: 'Hyundai Kona Electric', connector_type: 'Type2' }]
    },
    {
      customer_id: 4,
      name: 'Sneha Iyer',
      email: 'sneha.iyer@example.com',
      phone: '9741556677',
      address: { city: 'Bengaluru', pincode: '560001' },
      vehicles: [{ plate_number: 'KA-02-EV-7733', model: 'BYD Atto 3', connector_type: 'CCS2' }]
    }
  ]);

  await Station.insertMany([
    {
      station_id: 1,
      station_name: 'Indiranagar Hub',
      location: '100 Feet Road, Indiranagar',
      base_rate_per_kwh: 14.0,
      peak_multiplier: 1.5,
      charging_points: [
        { point_no: 1, power_kw: 60, status: 'Available' },
        { point_no: 2, power_kw: 22, status: 'Occupied' }
      ]
    },
    {
      station_id: 2,
      station_name: 'Koramangala FastCharge',
      location: '80 Feet Road, Koramangala',
      base_rate_per_kwh: 16.0,
      peak_multiplier: 1.5,
      charging_points: [
        { point_no: 1, power_kw: 120, status: 'Available' },
        { point_no: 2, power_kw: 60, status: 'Available' }
      ]
    },
    {
      station_id: 3,
      station_name: 'Whitefield Tech Park',
      location: 'ITPL Main Road, Whitefield',
      base_rate_per_kwh: 12.5,
      peak_multiplier: 1.5,
      charging_points: [
        { point_no: 1, power_kw: 50, status: 'Occupied' },
        { point_no: 2, power_kw: 22, status: 'Maintenance' }
      ]
    },
    {
      station_id: 4,
      station_name: 'MG Road SuperCharge',
      location: 'MG Road, Bengaluru',
      base_rate_per_kwh: 15.0,
      peak_multiplier: 1.5,
      charging_points: [
        { point_no: 1, power_kw: 120, status: 'Available' },
        { point_no: 2, power_kw: 60, status: 'Available' }
      ]
    },
    {
      station_id: 5,
      station_name: 'Electronic City Hub',
      location: 'Hosur Road, Electronic City',
      base_rate_per_kwh: 13.0,
      peak_multiplier: 1.5,
      charging_points: [
        { point_no: 1, power_kw: 60, status: 'Available' },
        { point_no: 2, power_kw: 22, status: 'Occupied' }
      ]
    },
    {
      station_id: 6,
      station_name: 'Hebbal Express Grid',
      location: 'Bellary Road, Hebbal',
      base_rate_per_kwh: 14.5,
      peak_multiplier: 1.5,
      charging_points: [
        { point_no: 1, power_kw: 120, status: 'Available' },
        { point_no: 2, power_kw: 60, status: 'Available' }
      ]
    }
  ]);

  await Booking.insertMany([
    { booking_id: 1, customer_id: 1, plate_number: 'KA-01-EV-4021', station_id: 1, point_no: 1, slot_start: new Date('2026-12-11T10:30:00'), status: 'Booked' },
    { booking_id: 2, customer_id: 2, plate_number: 'KA-03-EV-8812', station_id: 2, point_no: 1, slot_start: new Date('2026-12-11T19:15:00'), status: 'Booked' },
    { booking_id: 3, customer_id: 1, plate_number: 'KA-01-EV-4021', station_id: 2, point_no: 2, slot_start: new Date('2026-12-11T20:45:00'), status: 'Booked' },
    { booking_id: 4, customer_id: 3, plate_number: 'KA-05-EV-1940', station_id: 3, point_no: 1, slot_start: new Date('2026-12-12T09:15:00'), status: 'Booked' },
    { booking_id: 5, customer_id: 2, plate_number: 'KA-03-EV-8812', station_id: 1, point_no: 2, slot_start: new Date('2026-12-16T19:30:00'), status: 'Booked' },
    { booking_id: 6, customer_id: 3, plate_number: 'KA-05-EV-1940', station_id: 3, point_no: 1, slot_start: new Date('2026-12-16T14:00:00'), status: 'Booked' }
  ]);

  const initialSessions = [
    { session_id: 1, booking_id: 1, units_kwh: 32.5 },
    { session_id: 2, booking_id: 2, units_kwh: 41.0 },
    { session_id: 3, booking_id: 3, units_kwh: 28.0 },
    { session_id: 4, booking_id: 4, units_kwh: 24.0 }
  ];

  for (const s of initialSessions) {
    await Session.create(s);
  }
}

module.exports = { MONGO_URI, Customer, Station, Booking, Session, seedDatabase };