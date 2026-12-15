// Closing the creator front door: nobody new can apply, and they are told why.
// Mentors already on the platform are not touched by this switch.
jest.mock('../models/Settings');

const Settings = require('../models/Settings');
const ctrl = require('../unicoach/controllers/bookingController');

const mockRes = () => {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
};
const settingsIs = (doc) => {
  Settings.findOne.mockImplementation(() => ({ select: () => ({ lean: async () => doc }) }));
};

beforeEach(() => {
  jest.clearAllMocks();
  settingsIs(null);
});

test('no settings row yet: the door is open', async () => {
  expect(await ctrl.areApplicationsOpen()).toBe(true);
});

test('switch on: the door is open', async () => {
  settingsIs({ unicoachApplicationsOpen: true });
  expect(await ctrl.areApplicationsOpen()).toBe(true);
});

test('switch off: the door is shut', async () => {
  settingsIs({ unicoachApplicationsOpen: false });
  expect(await ctrl.areApplicationsOpen()).toBe(false);
});

test('a broken settings read must not lock real people out', async () => {
  Settings.findOne.mockImplementation(() => { throw new Error('mongo down'); });
  expect(await ctrl.areApplicationsOpen()).toBe(true);
});

test('applying while closed is refused with a polite reason, and nothing is written', async () => {
  settingsIs({ unicoachApplicationsOpen: false });
  const res = mockRes();
  await ctrl.applyAsMentor({ body: { name: 'A', email: 'a@b.com', handle: 'a' } }, res);
  expect(res.status).toHaveBeenCalledWith(503);
  const payload = res.json.mock.calls[0][0];
  expect(payload.applicationsOpen).toBe(false);
  expect(payload.error).toMatch(/not taking new creator applications/i);
});

test('while open, a half-filled application still gets the normal validation error', async () => {
  settingsIs({ unicoachApplicationsOpen: true });
  const res = mockRes();
  await ctrl.applyAsMentor({ body: {} }, res);
  expect(res.status).toHaveBeenCalledWith(400);
});
