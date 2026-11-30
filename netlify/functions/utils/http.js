export class HttpError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    if (fields !== undefined) {
      this.fields = fields;
    }
  }
}

export function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export function errorResponse(err) {
  if (err instanceof HttpError) {
    const error = {
      code: err.code,
      message: err.message,
      ...(err.fields ? { fields: err.fields } : {}),
    };
    return jsonResponse(err.status, {
      success: false,
      error,
    });
  }

  console.error('Unhandled error', err && err.name, err && err.message);
  return jsonResponse(500, {
    success: false,
    error: {
      code: 'INTERNAL',
      message: 'Something went wrong',
    },
  });
}

export function checkOrigin(request, appOrigin) {
  const origin = request.headers.get('origin');
  if (!origin) {
    return;
  }
  if (origin === appOrigin) {
    return;
  }
  throw new HttpError(403, 'FORBIDDEN_ORIGIN', 'Request not allowed');
}

/**
 * Builds a 302 redirect Response with security headers and optional Set-Cookie headers.
 */
export function redirect(url, cookies = []) {
  const headers = new Headers({
    Location: url,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  for (const cookie of cookies) {
    headers.append('Set-Cookie', cookie);
  }
  return new Response(null, { status: 302, headers });
}

/**
 * Returns a new Response with the given Set-Cookie header appended.
 */
export function appendCookie(response, cookieValue) {
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', cookieValue);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
