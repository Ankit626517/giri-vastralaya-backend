export const protectedCheck = (request, response) => {
  response.status(200).json({
    success: true,
    message: 'Protected route access granted',
    data: { userId: request.user.id, role: request.user.role },
  });
};

export const adminCheck = (request, response) => {
  response.status(200).json({
    success: true,
    message: 'Admin route access granted',
    data: { userId: request.user.id, role: request.user.role },
  });
};

export const verifiedCheck = (request, response) => {
  response.status(200).json({
    success: true,
    message: 'Verified-only route access granted',
    data: { userId: request.user.id, emailVerified: request.user.emailVerified },
  });
};

