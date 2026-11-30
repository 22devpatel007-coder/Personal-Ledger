import { HttpError } from './http.js';

const MAX_PDF_BYTES = Math.floor(5.5 * 1024 * 1024); // 5.5 MB
const EXPORT_TIMEOUT_MS = 6000;

/**
 * Fetches a PDF export from a Google export endpoint with a 6s timeout.
 * Returns the ArrayBuffer on 2xx, or null on non-2xx/timeout/network failure.
 */
async function fetchExportPdf(url, accessToken) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EXPORT_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      console.error('Google PDF export returned HTTP error status:', res.status);
      return null;
    }

    return await res.arrayBuffer();
  } catch {
    console.error('Google PDF export failed or timed out');
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Exports the user's spreadsheet as PDF using the Sheets export endpoint,
 * falling back to Drive files.export if the primary endpoint fails.
 */
export async function exportSpreadsheetPdf(config, spreadsheetId, accessToken) {
  const encodedId = encodeURIComponent(spreadsheetId);
  const primaryUrl = `https://docs.google.com/spreadsheets/d/${encodedId}/export?format=pdf&portrait=false&size=A4&fitw=true&gridlines=false&sheetnames=true`;
  const fallbackUrl = `https://www.googleapis.com/drive/v3/files/${encodedId}/export?mimeType=application/pdf`;

  let buf = await fetchExportPdf(primaryUrl, accessToken);
  if (!buf) {
    buf = await fetchExportPdf(fallbackUrl, accessToken);
  }

  if (!buf) {
    throw new HttpError(
      502,
      'SHEETS_ERROR',
      'PDF export unavailable; open the sheet and use File → Download'
    );
  }

  if (buf.byteLength > MAX_PDF_BYTES) {
    throw new HttpError(
      413,
      'EXPORT_TOO_LARGE',
      'PDF too large; open the sheet and use File → Download'
    );
  }

  return buf;
}
