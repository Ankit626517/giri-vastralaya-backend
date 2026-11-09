import { asyncHandler } from '../utils/async-handler.js';
import { getInventoryLogs } from '../services/inventory-log-service.js';

export const listInventoryLogs = asyncHandler(async (request, response) => {
  const result = await getInventoryLogs(request.query);

  response.status(200).json({
    success: true,
    data: result,
  });
});

export default {
  listInventoryLogs,
};
