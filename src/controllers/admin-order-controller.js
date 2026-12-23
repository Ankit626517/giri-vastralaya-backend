import {
  getAdminOrderDetails,
  getAdminOrderStats,
  getAdminOrderTimeline,
  listAdminOrders,
  updateAdminOrderStatus,
} from '../services/admin-order-service.js';
import {
  getAdminInvoiceDetails,
  getAdminInvoiceDownloadUrl,
  retryOrderInvoiceGeneration,
} from '../services/invoice-service.js';
import {
  correctOrderShipment,
  dispatchOrder,
  getAdminOrderShipment,
} from '../services/order-dispatch-service.js';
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

export const dispatchOrderController = asyncHandler(async (req, res) => {
  const { order, idempotentReplay } = await dispatchOrder({
    orderId: req.params.id,
    courierName: req.body.courierName,
    trackingNumber: req.body.trackingNumber,
    trackingUrl: req.body.trackingUrl ?? null,
    estimatedDeliveryDate: req.body.estimatedDeliveryDate ?? null,
    adminId: req.user._id,
    requestId: req.id || null,
  });

  res.status(200).json({
    success: true,
    message: idempotentReplay
      ? 'Order dispatch retrieved idempotently'
      : 'Order dispatched successfully',
    data: order,
  });
});

export const getAdminOrderShipmentController = asyncHandler(async (req, res) => {
  const shipment = await getAdminOrderShipment({ orderId: req.params.id });
  res.status(200).json({
    success: true,
    message: 'Admin order shipment details fetched successfully',
    data: shipment,
  });
});

export const correctOrderShipmentController = asyncHandler(async (req, res) => {
  const { shipment, noOp } = await correctOrderShipment({
    orderId: req.params.id,
    courierName: req.body.courierName,
    trackingNumber: req.body.trackingNumber,
    trackingUrl: req.body.trackingUrl,
    estimatedDeliveryDate: req.body.estimatedDeliveryDate,
    reason: req.body.reason,
    adminId: req.user._id,
    requestId: req.id || null,
  });

  res.status(200).json({
    success: true,
    message: noOp ? 'Shipment details unchanged' : 'Order shipment details updated successfully',
    data: shipment,
  });
});

export const retryAdminOrderInvoiceController = asyncHandler(async (req, res) => {
  const invoice = await retryOrderInvoiceGeneration({
    orderId: req.params.id,
    adminId: req.user._id,
    requestId: req.id || null,
  });

  res.status(200).json({
    success: true,
    message: 'Invoice ready',
    data: invoice,
  });
});

export const getAdminOrderInvoiceController = asyncHandler(async (req, res) => {
  const invoice = await getAdminInvoiceDetails({ orderId: req.params.id });
  res.status(200).json({
    success: true,
    message: 'Admin invoice details fetched successfully',
    data: invoice,
  });
});

export const downloadAdminOrderInvoiceController = asyncHandler(async (req, res) => {
  const download = await getAdminInvoiceDownloadUrl({ orderId: req.params.id });
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(200).json({
    success: true,
    message: 'Invoice download URL generated successfully',
    data: download,
  });
});

export default {
  listAdminOrdersController,
  getAdminOrderStatsController,
  getAdminOrderDetailsController,
  getAdminOrderTimelineController,
  updateAdminOrderStatusController,
  dispatchOrderController,
  getAdminOrderShipmentController,
  correctOrderShipmentController,
  retryAdminOrderInvoiceController,
  getAdminOrderInvoiceController,
  downloadAdminOrderInvoiceController,
};
