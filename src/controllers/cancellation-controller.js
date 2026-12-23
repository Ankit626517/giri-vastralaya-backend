import {
  getInventoryRestorationDetails,
  listInventoryRestorations,
  resolveInventoryRestoration,
} from '../services/inventory-restoration-service.js';
import {
  cancelOrder,
  getAdminCancellationDetails,
  getCustomerCancellationEligibility,
} from '../services/order-cancellation-service.js';
import { asyncHandler } from '../utils/async-handler.js';

export const cancelCustomerOrderController = asyncHandler(async (req, res) => {
  const { result, idempotentRetry } = await cancelOrder({
    orderId: req.params.id,
    actorType: 'customer',
    actorId: req.user._id,
    reasonCode: req.body.reasonCode,
    reasonNote: req.body.reasonNote ?? null,
    requestId: req.id || null,
  });

  res.status(200).json({
    success: true,
    message: idempotentRetry
      ? 'Order cancellation retrieved idempotently'
      : 'Order cancelled successfully',
    data: result,
  });
});

export const getCustomerCancellationEligibilityController = asyncHandler(async (req, res) => {
  const eligibility = await getCustomerCancellationEligibility({
    orderId: req.params.id,
    userId: req.user._id,
  });

  res.status(200).json({
    success: true,
    message: 'Cancellation eligibility fetched successfully',
    data: eligibility,
  });
});

export const cancelAdminOrderController = asyncHandler(async (req, res) => {
  const { result, idempotentRetry } = await cancelOrder({
    orderId: req.params.id,
    actorType: 'admin',
    actorId: req.user._id,
    reasonCode: req.body.reasonCode,
    reasonNote: req.body.reasonNote ?? null,
    requestId: req.id || null,
  });

  res.status(200).json({
    success: true,
    message: idempotentRetry
      ? 'Order cancellation retrieved idempotently'
      : 'Order cancelled by admin successfully',
    data: result,
  });
});

export const getAdminCancellationDetailsController = asyncHandler(async (req, res) => {
  const details = await getAdminCancellationDetails({
    orderId: req.params.id,
  });

  res.status(200).json({
    success: true,
    message: 'Order cancellation details fetched successfully',
    data: details,
  });
});

export const listInventoryRestorationsController = asyncHandler(async (req, res) => {
  const result = await listInventoryRestorations(req.query);

  res.status(200).json({
    success: true,
    message: 'Inventory restoration obligations fetched successfully',
    data: result,
  });
});

export const getInventoryRestorationDetailsController = asyncHandler(async (req, res) => {
  const restoration = await getInventoryRestorationDetails({
    restorationId: req.params.id,
  });

  res.status(200).json({
    success: true,
    message: 'Inventory restoration details fetched successfully',
    data: restoration,
  });
});

export const resolveInventoryRestorationController = asyncHandler(async (req, res) => {
  const { restoration, alreadyResolved } = await resolveInventoryRestoration({
    restorationId: req.params.id,
    items: req.body.items,
    reasonNote: req.body.reasonNote,
    adminId: req.user._id,
    requestId: req.id || null,
  });

  res.status(200).json({
    success: true,
    message: alreadyResolved
      ? 'Inventory restoration resolution retrieved idempotently'
      : 'Inventory restoration resolved successfully',
    data: restoration,
  });
});

export default {
  cancelCustomerOrderController,
  getCustomerCancellationEligibilityController,
  cancelAdminOrderController,
  getAdminCancellationDetailsController,
  listInventoryRestorationsController,
  getInventoryRestorationDetailsController,
  resolveInventoryRestorationController,
};
