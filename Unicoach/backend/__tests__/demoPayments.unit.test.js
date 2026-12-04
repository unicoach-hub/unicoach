// Bookings from the demo days must never reach a payout: that money was never charged.
const { payoutState, isSimulatedPayment } = require('../unicoach/services/weeklyPayoutService');

const booking = (paymentId) => ({
  amountPaid: 999,
  state: 'COMPLETED',
  payment: { paymentId },
  serviceId: { type: 'DIGITAL_ASSET' }, // normally READY straight away
});

test('the ids our own seeds and simulations produced are recognised', () => {
  expect(isSimulatedPayment('pay_sim_1790161709083')).toBe(true);
  expect(isSimulatedPayment('pay_direct_1790081562926')).toBe(true);
  expect(isSimulatedPayment('pay_test_simulation_123')).toBe(true);
});

test("a real Razorpay id is not mistaken for one", () => {
  // Srivats' booking, the first real payment UniCoach took
  expect(isSimulatedPayment('pay_U7XnSc8f9oBuz6')).toBe(false);
  expect(isSimulatedPayment('')).toBe(false);
  expect(isSimulatedPayment(undefined)).toBe(false);
});

test('a demo booking is never payable, however complete it looks', () => {
  expect(payoutState(booking('pay_sim_1790161709083'))).toBe('NONE');
  expect(payoutState(booking('pay_direct_1790081562926'))).toBe('NONE');
});

test('a real booking still is', () => {
  expect(payoutState(booking('pay_U7XnSc8f9oBuz6'))).toBe('READY');
});
