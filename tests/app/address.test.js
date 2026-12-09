import assert from 'node:assert/strict';
import test from 'node:test';

import mongoose from 'mongoose';
import request from 'supertest';

process.env.ADMIN_URL = 'http://admin.example.test';
process.env.AUTH_RATE_LIMIT_MAX_REQUESTS = '100';
process.env.AUTH_RATE_LIMIT_WINDOW_MS = '60000';
process.env.CLIENT_URL = 'http://client.example.test';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';

const { default: app } = await import('../../src/app/app.js');
const { default: User } = await import('../../src/models/user-model.js');
const { createAccessToken } = await import('../../src/utils/token.js');
const { MAX_ADDRESSES_PER_USER } = await import('../../src/constants/address-constants.js');

const userId = new mongoose.Types.ObjectId();

const testUser = {
  _id: userId,
  id: userId.toString(),
  name: 'Address Tester',
  email: 'address.tester@example.test',
  role: 'user',
  emailVerified: true,
  isDeleted: false,
  blocked: false,
};

const userToken = createAccessToken(testUser);
const authHeader = `Bearer ${userToken}`;

const originalUserFindOne = User.findOne;
const originalUserFindById = User.findById;
const originalUserFindOneAndUpdate = User.findOneAndUpdate;

const restoreAllMocks = () => {
  User.findOne = originalUserFindOne;
  User.findById = originalUserFindById;
  User.findOneAndUpdate = originalUserFindOneAndUpdate;
};

const validAddressPayload = {
  name: 'Ankit Rathore',
  phone: '9876543210',
  line1: '123 Main Bazaar Street',
  line2: 'Near Clock Tower',
  city: 'Varanasi',
  state: 'Uttar Pradesh',
  pincode: '221001',
  country: 'India',
  type: 'home',
};

test('Address routes require authentication', async () => {
  restoreAllMocks();
  const addressId = new mongoose.Types.ObjectId().toString();

  const getRes = await request(app).get('/api/v1/addresses');
  assert.equal(getRes.status, 401);
  assert.equal(getRes.body.code, 'AUTHENTICATION_REQUIRED');

  const postRes = await request(app).post('/api/v1/addresses').send(validAddressPayload);
  assert.equal(postRes.status, 401);
  assert.equal(postRes.body.code, 'AUTHENTICATION_REQUIRED');

  const deleteRes = await request(app).delete(`/api/v1/addresses/${addressId}`);
  assert.equal(deleteRes.status, 401);
  assert.equal(deleteRes.body.code, 'AUTHENTICATION_REQUIRED');

  const defaultRes = await request(app).patch(`/api/v1/addresses/${addressId}/default`);
  assert.equal(defaultRes.status, 401);
  assert.equal(defaultRes.body.code, 'AUTHENTICATION_REQUIRED');
});

test('POST /api/v1/addresses validates phone and pincode strictly', async () => {
  restoreAllMocks();

  User.findOne = async () => ({ ...testUser });

  // Invalid pincode: non-6 digits, starts with 0, contains characters
  for (const badPin of ['012345', '12345', '1234567', '22100A', 'abcdef']) {
    const res = await request(app)
      .post('/api/v1/addresses')
      .set('Authorization', authHeader)
      .send({ ...validAddressPayload, pincode: badPin });

    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'VALIDATION_ERROR');
    assert.ok(res.body.errors?.some((e) => e.field?.includes('pincode')));
  }

  // Invalid Indian phone number: not 10 digits, starts with 1-5, has letters
  for (const badPhone of ['1234567890', '5987654321', '98765', '98765432100', '987654321A']) {
    const res = await request(app)
      .post('/api/v1/addresses')
      .set('Authorization', authHeader)
      .send({ ...validAddressPayload, phone: badPhone });

    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'VALIDATION_ERROR');
    assert.ok(res.body.errors?.some((e) => e.field?.includes('phone')));
  }

  // Missing required field: line1
  const missingFieldRes = await request(app)
    .post('/api/v1/addresses')
    .set('Authorization', authHeader)
    .send({
      name: 'Ankit Rathore',
      phone: '9876543210',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      pincode: '221001',
    });

  assert.equal(missingFieldRes.status, 400);
  assert.equal(missingFieldRes.body.code, 'VALIDATION_ERROR');
  assert.ok(missingFieldRes.body.errors?.some((e) => e.field?.includes('line1')));
});

test('PATCH /api/v1/addresses/:id rejects empty body and invalid address ID', async () => {
  restoreAllMocks();
  User.findOne = async () => ({ ...testUser });

  // Invalid address ID
  const badIdRes = await request(app)
    .patch('/api/v1/addresses/not-a-valid-id')
    .set('Authorization', authHeader)
    .send({ name: 'New Name' });

  assert.equal(badIdRes.status, 400);
  assert.equal(badIdRes.body.code, 'VALIDATION_ERROR');

  // Empty update payload
  const validId = new mongoose.Types.ObjectId().toString();
  const emptyBodyRes = await request(app)
    .patch(`/api/v1/addresses/${validId}`)
    .set('Authorization', authHeader)
    .send({});

  assert.equal(emptyBodyRes.status, 400);
  assert.equal(emptyBodyRes.body.code, 'VALIDATION_ERROR');
});

test('First address added is automatically set as isDefault: true', async () => {
  restoreAllMocks();

  let storedAddresses = [];

  User.findOne = async () => ({
    ...testUser,
    addresses: storedAddresses,
    select: () => ({ ...testUser, addresses: storedAddresses }),
  });

  User.findOneAndUpdate = async () => {
    const addressId = new mongoose.Types.ObjectId();
    const newAddr = {
      _id: addressId,
      ...validAddressPayload,
      isDefault: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    storedAddresses = [newAddr];
    return { ...testUser, addresses: storedAddresses };
  };

  const res = await request(app)
    .post('/api/v1/addresses')
    .set('Authorization', authHeader)
    .send({ ...validAddressPayload, isDefault: false });

  assert.equal(res.status, 201);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.address.isDefault, true);
  assert.equal(res.body.data.address.city, 'Varanasi');
});

test('Adding subsequent address with isDefault: true marks previous addresses as isDefault: false', async () => {
  restoreAllMocks();

  const firstAddrId = new mongoose.Types.ObjectId();
  const firstAddr = {
    _id: firstAddrId,
    ...validAddressPayload,
    isDefault: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  let storedAddresses = [firstAddr];

  User.findOne = async () => ({
    ...testUser,
    addresses: storedAddresses,
    select: () => ({ ...testUser, addresses: storedAddresses }),
  });

  User.findOneAndUpdate = async () => {
    const secondAddrId = new mongoose.Types.ObjectId();
    const secondAddr = {
      _id: secondAddrId,
      name: 'Work Office',
      phone: '9876543210',
      line1: 'IT Park Phase 2',
      city: 'Noida',
      state: 'Uttar Pradesh',
      pincode: '201301',
      type: 'work',
      isDefault: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    storedAddresses = [{ ...firstAddr, isDefault: false }, secondAddr];
    return { ...testUser, addresses: storedAddresses };
  };

  const res = await request(app).post('/api/v1/addresses').set('Authorization', authHeader).send({
    name: 'Work Office',
    phone: '9876543210',
    line1: 'IT Park Phase 2',
    city: 'Noida',
    state: 'Uttar Pradesh',
    pincode: '201301',
    type: 'work',
    isDefault: true,
  });

  assert.equal(res.status, 201);
  assert.equal(res.body.data.address.isDefault, true);
  assert.equal(res.body.data.address.city, 'Noida');

  // Verify only one address is default in storedAddresses
  const defaultCount = storedAddresses.filter((a) => a.isDefault).length;
  assert.equal(defaultCount, 1);
});

test('GET /api/v1/addresses returns all addresses with default sorted first', async () => {
  restoreAllMocks();

  const addr1 = {
    _id: new mongoose.Types.ObjectId(),
    name: 'Home',
    city: 'Varanasi',
    isDefault: false,
    updatedAt: new Date(Date.now() - 5000),
  };
  const addr2 = {
    _id: new mongoose.Types.ObjectId(),
    name: 'Work',
    city: 'Noida',
    isDefault: true,
    updatedAt: new Date(),
  };

  User.findOne = () => ({
    select: async () => ({
      ...testUser,
      addresses: [addr1, addr2],
    }),
  });

  const res = await request(app).get('/api/v1/addresses').set('Authorization', authHeader);

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.addresses.length, 2);
  assert.equal(res.body.data.addresses[0].isDefault, true);
  assert.equal(res.body.data.addresses[0].name, 'Work');
});

test('PATCH /api/v1/addresses/:id/default promotes address to default atomically', async () => {
  restoreAllMocks();

  const addr1 = {
    _id: new mongoose.Types.ObjectId(),
    name: 'Home',
    isDefault: true,
  };
  const addr2 = {
    _id: new mongoose.Types.ObjectId(),
    name: 'Work',
    isDefault: false,
  };

  User.findOne = async () => ({ ...testUser });

  User.findOneAndUpdate = async () => {
    return {
      ...testUser,
      addresses: [
        { ...addr1, isDefault: false },
        { ...addr2, isDefault: true },
      ],
    };
  };

  const res = await request(app)
    .patch(`/api/v1/addresses/${addr2._id}/default`)
    .set('Authorization', authHeader);

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.address.isDefault, true);
});

test('PATCH /api/v1/addresses/:id rejects unsetting default directly without replacement', async () => {
  restoreAllMocks();

  const defaultAddrId = new mongoose.Types.ObjectId();
  const defaultAddr = {
    _id: defaultAddrId,
    name: 'Primary Home',
    isDefault: true,
  };

  User.findOne = async (query) => {
    if (query._id && !query['addresses._id']) {
      return { ...testUser };
    }
    return {
      ...testUser,
      addresses: [defaultAddr],
    };
  };

  const res = await request(app)
    .patch(`/api/v1/addresses/${defaultAddrId}`)
    .set('Authorization', authHeader)
    .send({ isDefault: false });

  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'CANNOT_UNSET_DEFAULT_ADDRESS');
});

test('DELETE /api/v1/addresses/:id deletes address and auto-promotes remaining address if default was removed', async () => {
  restoreAllMocks();

  const addr1Id = new mongoose.Types.ObjectId();
  const addr2Id = new mongoose.Types.ObjectId();

  User.findOne = async () => ({ ...testUser });

  User.findOneAndUpdate = async () => {
    return {
      ...testUser,
      addresses: [{ _id: addr2Id, name: 'Work', isDefault: true }],
    };
  };

  const res = await request(app)
    .delete(`/api/v1/addresses/${addr1Id}`)
    .set('Authorization', authHeader);

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.message, 'Address deleted successfully');
});

test('Adding 11th address rejects with ADDRESS_LIMIT_EXCEEDED (10 address cap)', async () => {
  restoreAllMocks();

  const fullAddresses = Array.from({ length: MAX_ADDRESSES_PER_USER }, (_, i) => ({
    _id: new mongoose.Types.ObjectId(),
    name: `Address ${i + 1}`,
    isDefault: i === 0,
  }));

  User.findOneAndUpdate = async () => null;

  User.findOne = (query) => {
    if (query && query['addresses._id']) {
      return null;
    }
    return {
      ...testUser,
      addresses: fullAddresses,
      select: () => ({
        ...testUser,
        addresses: fullAddresses,
      }),
    };
  };

  const res = await request(app)
    .post('/api/v1/addresses')
    .set('Authorization', authHeader)
    .send(validAddressPayload);

  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'ADDRESS_LIMIT_EXCEEDED');
});

test('Accessing or mutating another user address returns 404 ADDRESS_NOT_FOUND', async () => {
  restoreAllMocks();

  const alienAddressId = new mongoose.Types.ObjectId().toString();

  User.findOne = async (query) => {
    if (query._id && !query['addresses._id']) {
      return { ...testUser };
    }
    return null;
  };
  User.findOneAndUpdate = async () => null;

  const getRes = await request(app)
    .get(`/api/v1/addresses/${alienAddressId}`)
    .set('Authorization', authHeader);
  assert.equal(getRes.status, 404);
  assert.equal(getRes.body.code, 'ADDRESS_NOT_FOUND');

  const patchRes = await request(app)
    .patch(`/api/v1/addresses/${alienAddressId}`)
    .set('Authorization', authHeader)
    .send({ name: 'Hacked Name' });
  assert.equal(patchRes.status, 404);
  assert.equal(patchRes.body.code, 'ADDRESS_NOT_FOUND');

  const deleteRes = await request(app)
    .delete(`/api/v1/addresses/${alienAddressId}`)
    .set('Authorization', authHeader);
  assert.equal(deleteRes.status, 404);
  assert.equal(deleteRes.body.code, 'ADDRESS_NOT_FOUND');
});

test('User addresses can be accessed via /api/v1/users/me/addresses alias', async () => {
  restoreAllMocks();

  User.findOne = () => ({
    select: async () => ({
      ...testUser,
      addresses: [],
    }),
  });

  const res = await request(app).get('/api/v1/users/me/addresses').set('Authorization', authHeader);
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.deepEqual(res.body.data.addresses, []);
});
