import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import { MAX_ADDRESSES_PER_USER } from '../../src/constants/address-constants.js';
import User from '../../src/models/user-model.js';
import {
  addAddress,
  deleteAddress,
  getAddressById,
  listAddresses,
  setDefaultAddress,
  updateAddress,
} from '../../src/services/address-service.js';

describe('Integration 08: Address Management & Concurrency', () => {
  const createdUserIds = [];

  const createTestUser = async () => {
    const user = await User.create({
      name: 'Address IT Tester',
      email: `address.it.${Date.now()}.${Math.random().toString(36).substring(2, 8)}@example.test`,
      password: 'HashedTestPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
      addresses: [],
    });
    createdUserIds.push(user._id);
    return user;
  };

  before(async () => {
    await migrateIndexes({ apply: true });
  });

  after(async () => {
    if (createdUserIds.length > 0) {
      await User.deleteMany({ _id: { $in: createdUserIds } });
    }
  });

  it('38. First address added automatically becomes default and preserves single default invariant on Atlas', async () => {
    const user = await createTestUser();

    const address = await addAddress(user._id, {
      name: 'Ankit Rathore',
      phone: '9876543210',
      line1: 'B-14 Civil Lines',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      pincode: '221002',
      isDefault: false, // Even if false is passed, first address must become true
    });

    assert.ok(address._id);
    assert.equal(address.isDefault, true);
    assert.equal(address.city, 'Varanasi');

    const freshUser = await User.findById(user._id);
    assert.equal(freshUser.addresses.length, 1);
    assert.equal(freshUser.addresses[0].isDefault, true);
  });

  it('39. Adding subsequent address with isDefault: true atomically unsets previous default on Atlas', async () => {
    const user = await createTestUser();

    // 1st address (becomes default)
    const addr1 = await addAddress(user._id, {
      name: 'Home Address',
      phone: '9876543210',
      line1: 'House 1, Lane 4',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      pincode: '221001',
      type: 'home',
    });
    assert.equal(addr1.isDefault, true);

    // 2nd address without isDefault (stays false)
    const addr2 = await addAddress(user._id, {
      name: 'Office Address',
      phone: '9876543211',
      line1: 'Tower B, Cyber City',
      city: 'Gurugram',
      state: 'Haryana',
      pincode: '122002',
      type: 'work',
      isDefault: false,
    });

    assert.equal(addr2.isDefault, false);

    // 3rd address with isDefault: true (must become default and unset addr1)
    const addr3 = await addAddress(user._id, {
      name: 'Vacation Home',
      phone: '9876543212',
      line1: 'Villa 7, Beach Road',
      city: 'Panaji',
      state: 'Goa',
      pincode: '403001',
      type: 'other',
      isDefault: true,
    });

    assert.equal(addr3.isDefault, true);

    // Verify on Atlas database
    const freshUser = await User.findById(user._id);
    assert.equal(freshUser.addresses.length, 3);

    const defaultAddresses = freshUser.addresses.filter((a) => a.isDefault);
    assert.equal(defaultAddresses.length, 1);
    assert.equal(defaultAddresses[0]._id.toString(), addr3._id.toString());

    // Check listAddresses returns default address first
    const list = await listAddresses(user._id);
    assert.equal(list.length, 3);
    assert.equal(list[0]._id.toString(), addr3._id.toString());
    assert.equal(list[0].isDefault, true);
  });

  it('40. Explicit setDefaultAddress promotes target address and unsets all others atomically on Atlas', async () => {
    const user = await createTestUser();

    const addr1 = await addAddress(user._id, {
      name: 'Address 1',
      phone: '9876543210',
      line1: 'Street 1',
      city: 'Lucknow',
      state: 'Uttar Pradesh',
      pincode: '226001',
    });
    assert.equal(addr1.isDefault, true);

    const addr2 = await addAddress(user._id, {
      name: 'Address 2',
      phone: '9876543211',
      line1: 'Street 2',
      city: 'Kanpur',
      state: 'Uttar Pradesh',
      pincode: '208001',
      isDefault: false,
    });

    // Make addr2 default
    const updatedAddr2 = await setDefaultAddress(user._id, addr2._id);
    assert.equal(updatedAddr2.isDefault, true);

    const freshUser = await User.findById(user._id);
    const defaults = freshUser.addresses.filter((a) => a.isDefault);
    assert.equal(defaults.length, 1);
    assert.equal(defaults[0]._id.toString(), addr2._id.toString());
  });

  it('41. Deleting default address automatically promotes remaining address to default on Atlas', async () => {
    const user = await createTestUser();

    const addr1 = await addAddress(user._id, {
      name: 'Default Address',
      phone: '9876543210',
      line1: 'Street 1',
      city: 'Prayagraj',
      state: 'Uttar Pradesh',
      pincode: '211001',
    });

    const addr2 = await addAddress(user._id, {
      name: 'Secondary Address',
      phone: '9876543211',
      line1: 'Street 2',
      city: 'Ayodhya',
      state: 'Uttar Pradesh',
      pincode: '224123',
      isDefault: false,
    });

    assert.equal(addr1.isDefault, true);
    assert.equal(addr2.isDefault, false);

    // Delete the default address (addr1)
    await deleteAddress(user._id, addr1._id);

    // Verify addr2 was auto-promoted to default
    const freshUser = await User.findById(user._id);
    assert.equal(freshUser.addresses.length, 1);
    assert.equal(freshUser.addresses[0]._id.toString(), addr2._id.toString());
    assert.equal(freshUser.addresses[0].isDefault, true);
  });

  it('42. Deleting last remaining address results in an empty array cleanly on Atlas', async () => {
    const user = await createTestUser();

    const addr = await addAddress(user._id, {
      name: 'Only Address',
      phone: '9876543210',
      line1: 'Single Home',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      pincode: '221005',
    });

    await deleteAddress(user._id, addr._id);

    const freshUser = await User.findById(user._id);
    assert.equal(freshUser.addresses.length, 0);
  });

  it('43. Enforces 10-address capacity limit and rejects 11th address on Atlas', async () => {
    const user = await createTestUser();

    // Add 10 addresses
    for (let i = 1; i <= MAX_ADDRESSES_PER_USER; i++) {
      await addAddress(user._id, {
        name: `Person ${i}`,
        phone: '9876543210',
        line1: `Flat ${i}, Building A`,
        city: 'Jaipur',
        state: 'Rajasthan',
        pincode: '302001',
      });
    }

    const freshUser = await User.findById(user._id);
    assert.equal(freshUser.addresses.length, 10);

    // Attempting 11th address must reject with ADDRESS_LIMIT_EXCEEDED
    await assert.rejects(
      async () => {
        await addAddress(user._id, {
          name: 'Person 11',
          phone: '9876543210',
          line1: 'Flat 11, Overflow Building',
          city: 'Jaipur',
          state: 'Rajasthan',
          pincode: '302001',
        });
      },
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.equal(err.code, 'ADDRESS_LIMIT_EXCEEDED');
        return true;
      },
    );
  });

  it('44. Cross-user isolation guarantees User B cannot read, mutate, or delete User A address on Atlas', async () => {
    const userA = await createTestUser();
    const userB = await createTestUser();

    const addrA = await addAddress(userA._id, {
      name: 'User A Secret Address',
      phone: '9876543210',
      line1: 'Confidential Villa',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560001',
    });

    // User B tries to read User A's address
    await assert.rejects(
      async () => {
        await getAddressById(userB._id, addrA._id);
      },
      (err) => {
        assert.equal(err.statusCode, 404);
        assert.equal(err.code, 'ADDRESS_NOT_FOUND');
        return true;
      },
    );

    // User B tries to update User A's address
    await assert.rejects(
      async () => {
        await updateAddress(userB._id, addrA._id, { name: 'Hacked Address' });
      },
      (err) => {
        assert.equal(err.statusCode, 404);
        assert.equal(err.code, 'ADDRESS_NOT_FOUND');
        return true;
      },
    );

    // User B tries to delete User A's address
    await assert.rejects(
      async () => {
        await deleteAddress(userB._id, addrA._id);
      },
      (err) => {
        assert.equal(err.statusCode, 404);
        assert.equal(err.code, 'ADDRESS_NOT_FOUND');
        return true;
      },
    );

    // Confirm User A's address is untouched on Atlas
    const userAFresh = await User.findById(userA._id);
    assert.equal(userAFresh.addresses.length, 1);
    assert.equal(userAFresh.addresses[0].name, 'User A Secret Address');
  });

  it('45. Updating address details preserves default status and reflects updated timestamp on Atlas', async () => {
    const user = await createTestUser();

    const addr = await addAddress(user._id, {
      name: 'Original Recipient',
      phone: '9876543210',
      line1: 'Old Street 10',
      city: 'Delhi',
      state: 'Delhi',
      pincode: '110001',
    });

    const originalUpdatedAt = addr.updatedAt;

    // Small delay to ensure timestamp difference
    await new Promise((r) => setTimeout(r, 10));

    const updated = await updateAddress(user._id, addr._id, {
      name: 'Updated Recipient',
      line1: 'New Street 20',
      line2: 'Near Metro Gate 3',
    });

    assert.equal(updated.name, 'Updated Recipient');
    assert.equal(updated.line1, 'New Street 20');
    assert.equal(updated.line2, 'Near Metro Gate 3');
    assert.equal(updated.city, 'Delhi'); // Unchanged
    assert.equal(updated.isDefault, true); // Preserved
    assert.ok(new Date(updated.updatedAt) >= new Date(originalUpdatedAt));
  });
});
