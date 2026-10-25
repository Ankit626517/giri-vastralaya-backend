export const getHealth = (_request, response) => {
  response.status(200).json({
    success: true,
    message: 'Server is healthy',
    data: {
      status: 'ok',
    },
  });
};
