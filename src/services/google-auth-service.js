import { OAuth2Client } from 'google-auth-library';
import { getGoogleClientId } from '../config/env.js';
import { AppError } from '../utils/app-error.js';

let oauthClient;

const getOAuthClient = () => {
  if (!oauthClient) {
    oauthClient = new OAuth2Client(getGoogleClientId());
  }

  return oauthClient;
};

export const verifyGoogleIdToken = async (idToken) => {
  const clientId = getGoogleClientId();
  const client = getOAuthClient();

  try {
    const ticket = await client.verifyIdToken({
      idToken,
      audience: clientId,
    });

    const payload = ticket.getPayload();

    if (!payload) {
      throw new Error('Google token payload is missing');
    }

    const validIssuers = ['accounts.google.com', 'https://accounts.google.com'];
    if (!validIssuers.includes(payload.iss)) {
      throw new Error('Invalid token issuer');
    }

    if (payload.aud !== clientId) {
      throw new Error('Invalid token audience');
    }

    if (!payload.email_verified) {
      throw new AppError('Google account email is not verified', 400, 'GOOGLE_EMAIL_NOT_VERIFIED');
    }

    return {
      googleId: payload.sub,
      email: payload.email.toLowerCase().trim(),
      name: payload.name?.trim() || payload.email.split('@')[0],
      picture: payload.picture,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }

    throw new AppError('Google authentication failed', 401, 'INVALID_GOOGLE_TOKEN');
  }
};

const googleAuthService = { verifyGoogleIdToken };

export default googleAuthService;
