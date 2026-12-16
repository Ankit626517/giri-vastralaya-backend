import mongoose from 'mongoose';

import { MAX_ADDRESSES_PER_USER } from '../constants/address-constants.js';
import User from '../models/user-model.js';
import { AppError } from '../utils/app-error.js';

/**
 * Returns all saved addresses for an authenticated user,
 * with the default address sorted first, followed by newest updated.
 */
export async function listAddresses(userId) {
  const user = await User.findOne({ _id: userId, isDeleted: false, blocked: false }).select(
    'addresses',
  );
  if (!user) {
    throw new AppError('User not found or account inactive', 404, 'USER_NOT_FOUND');
  }

  const addresses = (user.addresses || []).slice().sort((a, b) => {
    if (a.isDefault && !b.isDefault) return -1;
    if (!a.isDefault && b.isDefault) return 1;
    return new Date(b.updatedAt) - new Date(a.updatedAt);
  });

  return addresses;
}

/**
 * Retrieves a single address by ID for the authenticated user.
 */
export async function getAddressById(userId, addressId, { session = null } = {}) {
  const addressObjectId = new mongoose.Types.ObjectId(addressId);
  const user = await User.findOne(
    {
      _id: userId,
      'addresses._id': addressObjectId,
      isDeleted: false,
      blocked: false,
    },
    { 'addresses.$': 1 },
    session ? { session } : undefined,
  );

  if (!user || !user.addresses || user.addresses.length === 0) {
    throw new AppError('Address not found', 404, 'ADDRESS_NOT_FOUND');
  }

  return user.addresses[0];
}

/**
 * Adds a new address for the authenticated user.
 * - Enforces MAX_ADDRESSES_PER_USER = 10.
 * - If user has 0 addresses, automatically marks isDefault: true.
 * - If isDefault: true is passed, atomically sets isDefault: false on all existing addresses.
 */
export async function addAddress(userId, addressData) {
  const addressObjectId = new mongoose.Types.ObjectId();
  const now = new Date();

  const newAddressDoc = {
    _id: addressObjectId,
    name: addressData.name,
    phone: addressData.phone,
    alternatePhone: addressData.alternatePhone || null,
    line1: addressData.line1,
    line2: addressData.line2 || null,
    city: addressData.city,
    state: addressData.state,
    pincode: addressData.pincode,
    country: addressData.country || 'India',
    type: addressData.type || 'home',
    isDefault: Boolean(addressData.isDefault),
    createdAt: now,
    updatedAt: now,
  };

  const updatePipeline = [
    {
      $set: {
        addresses: {
          $let: {
            vars: {
              makeDefault: {
                $or: [{ $eq: [{ $size: '$addresses' }, 0] }, Boolean(addressData.isDefault)],
              },
            },
            in: {
              $concatArrays: [
                {
                  $map: {
                    input: '$addresses',
                    as: 'addr',
                    in: {
                      $cond: [
                        '$$makeDefault',
                        { $mergeObjects: ['$$addr', { isDefault: false }] },
                        '$$addr',
                      ],
                    },
                  },
                },
                [
                  {
                    $mergeObjects: [newAddressDoc, { isDefault: '$$makeDefault' }],
                  },
                ],
              ],
            },
          },
        },
      },
    },
  ];

  const updatedUser = await User.findOneAndUpdate(
    {
      _id: userId,
      isDeleted: false,
      blocked: false,
      $expr: { $lt: [{ $size: '$addresses' }, MAX_ADDRESSES_PER_USER] },
    },
    updatePipeline,
    { returnDocument: 'after', updatePipeline: true },
  );

  if (!updatedUser) {
    // Determine whether user does not exist or capacity was exceeded
    const user = await User.findOne({ _id: userId, isDeleted: false, blocked: false }).select(
      'addresses',
    );
    if (!user) {
      throw new AppError('User not found or account inactive', 404, 'USER_NOT_FOUND');
    }
    if ((user.addresses || []).length >= MAX_ADDRESSES_PER_USER) {
      throw new AppError(
        `Maximum ${MAX_ADDRESSES_PER_USER} addresses allowed per account`,
        400,
        'ADDRESS_LIMIT_EXCEEDED',
      );
    }
    throw new AppError('Failed to create address', 500, 'ADDRESS_CREATE_FAILED');
  }

  const createdAddress =
    updatedUser.addresses.find(
      (a) => a._id && typeof a._id.equals === 'function' && a._id.equals(addressObjectId),
    ) || updatedUser.addresses[updatedUser.addresses.length - 1];
  return createdAddress;
}

/**
 * Updates an existing address by ID.
 * - If isDefault: true is passed, atomically unsets isDefault on all other addresses.
 * - Prevents unsetting isDefault: false on the currently default address (a default is required).
 */
export async function updateAddress(userId, addressId, updateData) {
  const addressObjectId = new mongoose.Types.ObjectId(addressId);
  const user = await User.findOne(
    {
      _id: userId,
      'addresses._id': addressObjectId,
      isDeleted: false,
      blocked: false,
    },
    { 'addresses.$': 1 },
  );

  if (!user || !user.addresses || user.addresses.length === 0) {
    throw new AppError('Address not found', 404, 'ADDRESS_NOT_FOUND');
  }

  const existingAddress = user.addresses[0];

  // Disallow explicitly turning isDefault from true to false without selecting another default
  if (existingAddress.isDefault && updateData.isDefault === false) {
    throw new AppError(
      'Cannot unset default address directly. Please set another address as default instead.',
      400,
      'CANNOT_UNSET_DEFAULT_ADDRESS',
    );
  }

  const now = new Date();
  const willBeDefault =
    updateData.isDefault === true || (existingAddress.isDefault && updateData.isDefault !== false);

  const sanitizedUpdate = { ...updateData, updatedAt: now };
  if (willBeDefault) {
    sanitizedUpdate.isDefault = true;
  }

  const updatePipeline = [
    {
      $set: {
        addresses: {
          $map: {
            input: '$addresses',
            as: 'addr',
            in: {
              $cond: [
                { $eq: ['$$addr._id', addressObjectId] },
                { $mergeObjects: ['$$addr', sanitizedUpdate] },
                willBeDefault ? { $mergeObjects: ['$$addr', { isDefault: false }] } : '$$addr',
              ],
            },
          },
        },
      },
    },
  ];

  const updatedUser = await User.findOneAndUpdate(
    {
      _id: userId,
      'addresses._id': addressObjectId,
      isDeleted: false,
      blocked: false,
    },
    updatePipeline,
    { returnDocument: 'after', updatePipeline: true },
  );

  if (!updatedUser) {
    throw new AppError('Address not found', 404, 'ADDRESS_NOT_FOUND');
  }

  return updatedUser.addresses.find((a) => a._id.equals(addressObjectId));
}

/**
 * Atomically promotes an existing address to be the user's default address.
 * Sets isDefault: true on target and isDefault: false on all others.
 */
export async function setDefaultAddress(userId, addressId) {
  const addressObjectId = new mongoose.Types.ObjectId(addressId);
  const now = new Date();

  const updatePipeline = [
    {
      $set: {
        addresses: {
          $map: {
            input: '$addresses',
            as: 'addr',
            in: {
              $cond: [
                { $eq: ['$$addr._id', addressObjectId] },
                { $mergeObjects: ['$$addr', { isDefault: true, updatedAt: now }] },
                { $mergeObjects: ['$$addr', { isDefault: false }] },
              ],
            },
          },
        },
      },
    },
  ];

  const updatedUser = await User.findOneAndUpdate(
    {
      _id: userId,
      'addresses._id': addressObjectId,
      isDeleted: false,
      blocked: false,
    },
    updatePipeline,
    { returnDocument: 'after', updatePipeline: true },
  );

  if (!updatedUser) {
    throw new AppError('Address not found', 404, 'ADDRESS_NOT_FOUND');
  }

  return updatedUser.addresses.find((a) => a._id.equals(addressObjectId));
}

/**
 * Deletes an address by ID.
 * If the deleted address was default, automatically promotes the first remaining address to default.
 */
export async function deleteAddress(userId, addressId) {
  const addressObjectId = new mongoose.Types.ObjectId(addressId);
  const now = new Date();

  const updatePipeline = [
    {
      $set: {
        addresses: {
          $let: {
            vars: {
              filtered: {
                $filter: {
                  input: '$addresses',
                  as: 'a',
                  cond: { $ne: ['$$a._id', addressObjectId] },
                },
              },
              wasDefault: {
                $reduce: {
                  input: '$addresses',
                  initialValue: false,
                  in: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$$this._id', addressObjectId] },
                          { $eq: ['$$this.isDefault', true] },
                        ],
                      },
                      true,
                      '$$value',
                    ],
                  },
                },
              },
            },
            in: {
              $cond: [
                {
                  $and: ['$$wasDefault', { $gt: [{ $size: '$$filtered' }, 0] }],
                },
                {
                  $map: {
                    input: '$$filtered',
                    as: 'rem',
                    in: {
                      $cond: [
                        { $eq: ['$$rem._id', { $arrayElemAt: ['$$filtered._id', 0] }] },
                        { $mergeObjects: ['$$rem', { isDefault: true, updatedAt: now }] },
                        '$$rem',
                      ],
                    },
                  },
                },
                '$$filtered',
              ],
            },
          },
        },
      },
    },
  ];

  const updatedUser = await User.findOneAndUpdate(
    {
      _id: userId,
      'addresses._id': addressObjectId,
      isDeleted: false,
      blocked: false,
    },
    updatePipeline,
    { returnDocument: 'after', updatePipeline: true },
  );

  if (!updatedUser) {
    throw new AppError('Address not found', 404, 'ADDRESS_NOT_FOUND');
  }

  return { message: 'Address deleted successfully' };
}
