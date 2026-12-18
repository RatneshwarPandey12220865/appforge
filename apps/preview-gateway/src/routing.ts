/**
 * Extract the project slug from a preview Host header.
 *   "abc123xyz0.preview.example.dev"      -> "abc123xyz0"
 *   "abc123xyz0.preview.localhost:8080"   -> "abc123xyz0"
 * Returns null for hosts that are not a direct child of the preview domain.
 */
export function slugFromHost(host: string | undefined, previewDomain: string): string | null {
  if (!host) return null;
  const h = host.toLowerCase();
  const domain = previewDomain.toLowerCase();
  const hostNoPort = h.replace(/:\d+$/, "");
  const domainNoPort = domain.replace(/:\d+$/, "");
  const suffix = `.${domainNoPort}`;
  if (!hostNoPort.endsWith(suffix)) return null;
  const sub = hostNoPort.slice(0, -suffix.length);
  if (!/^[a-z0-9]{6,32}$/.test(sub)) return null;
  return sub;
}
