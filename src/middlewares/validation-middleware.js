import { AppError } from '../utils/app-error.js';

export const validate = (schema) => (request, _response, next) => {
  const result = schema.safeParse({
    body: request.body ?? {},
    params: request.params ?? {},
    query: request.query ?? {},
  });

  if (!result.success) {
    const errors = result.error.issues.map((issue) => ({
      field:
        issue.code === 'unrecognized_keys'
          ? [...issue.path, issue.keys[0]].join('.')
          : issue.path.join('.') || 'request',
      message: issue.message,
      code: issue.code,
    }));

    return next(new AppError('Validation failed', 400, 'VALIDATION_ERROR', errors));
  }

  request.body = result.data.body;
  request.params = result.data.params;
  request.query = result.data.query;
  return next();
};
