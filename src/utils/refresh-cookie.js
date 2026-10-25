import { getTokenExpiryDate } from './token.js';

const refreshCookieBaseOptions = {
  httpOnly: true,
  path: '/api/v1/auth',
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
};

export const setRefreshTokenCookie = (response, refreshToken) => {
  const expiresAt = getTokenExpiryDate(refreshToken);

  response.cookie('refreshToken', refreshToken, {
    ...refreshCookieBaseOptions,
    expires: expiresAt,
  });
};

export const clearRefreshTokenCookie = (response) => {
  response.clearCookie('refreshToken', refreshCookieBaseOptions);
};
