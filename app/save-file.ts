/** Lets the browser download `blob` as `fileName`. */
export function saveFile(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Revoking right away can cancel a large download in some browsers.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
