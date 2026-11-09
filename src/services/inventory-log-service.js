import InventoryLog from '../models/inventory-log-model.js';

export const getInventoryLogs = async ({
  sku,
  product,
  reason,
  startDate,
  endDate,
  page = 1,
  limit = 20,
}) => {
  const query = {};

  if (sku) {
    query.sku = sku.trim().toUpperCase();
  }

  if (product) {
    query.product = product;
  }

  if (reason) {
    query.reason = reason;
  }

  if (startDate || endDate) {
    query.createdAt = {};
    if (startDate) {
      query.createdAt.$gte = new Date(startDate);
    }
    if (endDate) {
      const end = new Date(endDate);
      // If date-only format (YYYY-MM-DD), set to end of day
      if (typeof endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
        end.setUTCHours(23, 59, 59, 999);
      }
      query.createdAt.$lte = end;
    }
  }

  const skip = (page - 1) * limit;

  const [total, logs] = await Promise.all([
    InventoryLog.countDocuments(query),
    InventoryLog.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .populate('product', 'title slug')
      .lean(),
  ]);

  const pages = Math.ceil(total / limit) || 1;

  return {
    logs,
    pagination: {
      page,
      limit,
      total,
      pages,
    },
  };
};

export default {
  getInventoryLogs,
};
