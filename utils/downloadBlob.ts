/** Triggers a browser download and defers object URL revocation so Safari/WebKit finishes reading the blob. */
export function downloadBlob(blob: Blob, filename: string, revokeAfterMs = 15_000): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), revokeAfterMs);
}

/** Triggers a browser download for UTF-8 text content with delayed object URL revocation. */
export function downloadText(text: string, filename: string, mimeType: string, revokeAfterMs = 15_000): void {
  downloadBlob(new Blob([text], { type: mimeType }), filename, revokeAfterMs);
}
