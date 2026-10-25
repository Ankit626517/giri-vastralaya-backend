import crypto from 'node:crypto';

const SAFE_REQUEST_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export const requestIdMiddleware = (request, response, next) => {
  const incomingId = request.get('X-Request-Id');
  const requestId =
    incomingId && SAFE_REQUEST_ID_REGEX.test(incomingId) ? incomingId : crypto.randomUUID();

  request.id = requestId;
  response.setHeader('X-Request-Id', requestId);
  next();
};

export default requestIdMiddleware;
