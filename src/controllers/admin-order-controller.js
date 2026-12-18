import {
  getAdminOrderDetails,
  getAdminOrderStats,
  getAdminOrderTimeline,
  listAdminOrders,
  updateAdminOrderStatus,
} from '../services/admin-order-service.js';
import { asyncHandler } from '../utils/async-handler.js';

export const listAdminOrdersController = asyncHandler(async (req, res) => {
  const result = await listAdminOrders(req.query);
  res.status(200).json({
    success: true,
    message: 'Admin orders fetched successfully',
    data: result,
  });
});

export const getAdminOrderStatsController = asyncHandler(async (req, res) => {
  const stats = await getAdminOrderStats(req.query);
  res.status(200).json({
    success: true,
    message: 'Admin order statistics fetched successfully',
    data: stats,
  });
});

export const getAdminOrderDetailsController = asyncHandler(async (req, res) => {
  const order = await getAdminOrderDetails({ orderId: req.params.id });
  res.status(200).json({
    success: true,
    message: 'Admin order details fetched successfully',
    data: order,
  });
});

export const getAdminOrderTimelineController = asyncHandler(async (req, res) => {
  const timeline = await getAdminOrderTimeline({ orderId: req.params.id });
  res.status(200).json({
    success: true,
    message: 'Admin order timeline fetched successfully',
    data: timeline,
  });
});

export const updateAdminOrderStatusController = asyncHandler(async (req, res) => {
  const { order, alreadyInStatus } = await updateAdminOrderStatus({
    orderId: req.params.id,
    status: req.body.status,
    reason: req.body.reason ?? null,
    adminId: req.user._id,
    requestId: req.id || null,
  });

  res.status(200).json({
    success: true,
    message: alreadyInStatus
      ? 'Order is already in PROCESSING status'
      : 'Order status updated to PROCESSING successfully',
    data: order,
  });
});

export default {
  listAdminOrdersController,
  getAdminOrderStatsController,
  getAdminOrderDetailsController,
  getAdminOrderTimelineController,
  updateAdminOrderStatusController,
};
