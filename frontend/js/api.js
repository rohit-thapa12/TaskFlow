export class ApiError extends Error {
  constructor(status, message, fields = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

// Kept in memory, never in localStorage, so injected scripts cannot read it from storage.
let token;
let userId;

async function send(method, path, body) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.');
  }

  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const { message = 'Something went wrong. Please try again.', fields } = data?.error ?? {};
    throw new ApiError(response.status, message, fields);
  }
  return data;
}

// Gets a new token with the HttpOnly cookie: when the page opens, and when the token expires.
export async function restoreSession() {
  const data = await send('POST', '/auth/refresh');
  if (!data) throw new ApiError(401, 'Please log in to continue');
  // Another tab may have logged in again, which replaces the cookie.
  if (userId && data.user.id !== userId) {
    location.reload(); // a different account: never send this user's changes to it
    throw new ApiError(403, 'You are now logged in to another account.');
  }
  token = data.token;
  userId = data.user.id;
  return data.user;
}

export async function api(method, path, body) {
  try {
    const data = await send(method, path, body).catch(async (err) => {
      if (err.status !== 401 || !userId) throw err;
      await restoreSession();
      return send(method, path, body);
    });
    if (data?.token) token = data.token;
    if (data?.user) userId = data.user.id;
    return data;
  } catch (err) {
    if (err.status === 401 && userId) {
      err.message = 'Your session has ended. Copy any unsaved text, then reload the page to log in.';
    }
    throw err;
  }
}
