import {
  addAddress,
  deleteAddress,
  getAddressById,
  listAddresses,
  setDefaultAddress,
  updateAddress,
} from '../services/address-service.js';

export async function getAddresses(req, res) {
  const addresses = await listAddresses(req.user.id);
  return res.status(200).json({
    success: true,
    message: 'Addresses retrieved successfully',
    data: { addresses },
  });
}

export async function getAddress(req, res) {
  const address = await getAddressById(req.user.id, req.params.id);
  return res.status(200).json({
    success: true,
    message: 'Address retrieved successfully',
    data: { address },
  });
}

export async function createAddress(req, res) {
  const address = await addAddress(req.user.id, req.body);
  return res.status(201).json({
    success: true,
    message: 'Address added successfully',
    data: { address },
  });
}

export async function patchAddress(req, res) {
  const address = await updateAddress(req.user.id, req.params.id, req.body);
  return res.status(200).json({
    success: true,
    message: 'Address updated successfully',
    data: { address },
  });
}

export async function setDefault(req, res) {
  const address = await setDefaultAddress(req.user.id, req.params.id);
  return res.status(200).json({
    success: true,
    message: 'Default address updated successfully',
    data: { address },
  });
}

export async function removeAddress(req, res) {
  const result = await deleteAddress(req.user.id, req.params.id);
  return res.status(200).json({
    success: true,
    message: result.message,
    data: null,
  });
}

