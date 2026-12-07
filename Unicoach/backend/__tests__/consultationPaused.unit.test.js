// Pausing the calls: the page is told, and the API turns bookings away.
jest.mock('../models/Consultation');
jest.mock('../models/ConsultationAvailability');
jest.mock('../unicoach/services/paymentService', () => ({
  createRazorpayOrder: jest.fn(async () => ({ orderId: 'order_1', amount: 0, currency: 'INR', keyId: 'rzp_test_x' })),
  verifyRazorpayPayment: jest.fn(async () => ({ verified: true })),
}));
jest.mock('../utils/email', () => ({ sendEmail: jest.fn(async () => ({})) }));

const Consultation = require('../models/Consultation');
const ConsultationAvailability = require('../models/ConsultationAvailability');
const ctrl = require('../controllers/consultationController');
const { SLOT_TIMES } = require('../config/consultations');

const mockRes = () => {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
};
const lean = (v) => ({ select: () => ({ lean: async () => v }) });
const futureDate = (days = 3) => new Date(Date.now() + days * 864e5 + 5.5 * 3600e3).toISOString().slice(0, 10);

let availability = null;
beforeEach(() => {
  jest.clearAllMocks();
  availability = null;
  ConsultationAvailability.findOne.mockImplementation(() => ({ lean: async () => availability }));
  Consultation.find.mockReturnValue(lean([]));
});

const body = (res) => res.json.mock.calls[0][0];

test('while calls run, the page gets open days and no pause flag', async () => {
  const res = mockRes();
  await ctrl.getConfig({}, res);
  expect(body(res).paused).toBe(false);
  expect(body(res).days.some((d) => d.slots.length)).toBe(true);
});

test('paused: the page is given no times at all, and told why', async () => {
  availability = { paused: true };
  const res = mockRes();
  await ctrl.getConfig({}, res);
  expect(body(res).paused).toBe(true);
  expect(body(res).days).toEqual([]);
  // the services and price still load, so the rest of the site is unaffected
  expect(body(res).services.length).toBeGreaterThan(0);
});

test('paused: a booking sent anyway is refused, and nothing is written', async () => {
  availability = { paused: true };
  const res = mockRes();
  await ctrl.create({
    body: {
      service: 'counselling', date: futureDate(2), time: SLOT_TIMES[0],
      name: 'Malavika', email: 'm@example.com', phone: '9876543210',
    },
  }, res);
  expect(res.status).toHaveBeenCalledWith(503);
  expect(body(res).message).toMatch(/paused/i);
  expect(Consultation.create).not.toHaveBeenCalled();
});

test('admin can switch it back on', async () => {
  ConsultationAvailability.findOneAndUpdate.mockImplementation((q, update) => ({
    lean: async () => ({ weekly: {}, overrides: [], paused: update.paused }),
  }));
  const res = mockRes();
  await ctrl.adminSaveAvailability({ body: { weekly: {}, overrides: [], paused: false } }, res);
  expect(body(res).paused).toBe(false);
});
