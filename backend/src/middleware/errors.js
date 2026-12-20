export class HttpError extends Error {
  // fields maps input names to messages, e.g. { title: 'Title is required' }
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

function toHttpError(err) {
  if (err instanceof HttpError) return err;
  if (err.type === 'entity.parse.failed') return new HttpError(400, 'The body is not valid JSON');
  if (err.type === 'entity.too.large') return new HttpError(413, 'The request body is too large');
  if (err.code === 11000 && err.keyPattern?.email) {
    const message = 'An account with this email already exists';
    return new HttpError(409, message, { email: message });
  }
  // Other 4xx errors raised by Express itself, such as a malformed URL.
  if (err.status >= 400 && err.status < 500) return new HttpError(err.status, 'Invalid request');
  return null;
}

// Express recognises error handlers by their four parameters.
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  const known = toHttpError(err);
  if (!known) console.error(err);

  const { status, message, fields } =
    known ?? new HttpError(500, 'Something went wrong on our side. Please try again.');
  res.status(status).json({ error: { message, fields } });
}
