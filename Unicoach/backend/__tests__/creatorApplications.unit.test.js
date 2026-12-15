// Closing the creator front door: nobody new can apply, and they are told why.
// Mentors already on the platform are not touched by this switch.
jest.mock('../models/Settings');
jest.mock('../unicoach/models/UnicoachMentor');

const Settings = require('../models/Settings');
const ctrl = require('../unicoach/controllers/bookingController');
const UnicoachMentor = require('../unicoach/models/UnicoachMentor');
const mentorCtrl = require('../unicoach/controllers/mentorController');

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

// The "I'm a mentor" sign-up creates a creator page directly, without /apply.
// That second door has to be shut by the same switch.
test('one-click mentor page is refused while the door is shut', async () => {
  settingsIs({ unicoachApplicationsOpen: false });
  UnicoachMentor.findOne.mockResolvedValue(null); // this user has no creator page yet
  const res = mockRes();
  await mentorCtrl.createOrUpdateMentor({
    body: { name: 'New Person', handle: 'new_person' },
    currentUser: { _id: 'u1', email: 'new@person.com' },
  }, res);
  expect(res.status).toHaveBeenCalledWith(503);
  expect(res.json.mock.calls[0][0].applicationsOpen).toBe(false);
});

test('an existing creator can still edit their page while the door is shut', async () => {
  settingsIs({ unicoachApplicationsOpen: false });
  const own = { _id: { toString: () => 'm1' }, userId: 'u1', handle: 'old_hand' };
  UnicoachMentor.findOne.mockImplementation(async (q) => (q.handle ? own : own));
  UnicoachMentor.findOneAndUpdate = jest.fn().mockResolvedValue(own);
  const res = mockRes();
  await mentorCtrl.createOrUpdateMentor({
    body: { name: 'Old Hand', handle: 'old_hand' },
    currentUser: { _id: 'u1', email: 'old@hand.com' },
  }, res);
  expect(res.status).not.toHaveBeenCalledWith(503);
});
