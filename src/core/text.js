/** Decode bytes as UTF-8 if valid, otherwise fall back (default windows-1254, common for Turkish ANSI files). */
export function decodeText(bytes, fallback = 'windows-1254') {
  let b = bytes;
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(b.subarray(2)), encoding: 'utf-16le' };
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(b.subarray(2)), encoding: 'utf-16be' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(b), encoding: 'utf-8' };
  } catch {
    try {
      return { text: new TextDecoder(fallback).decode(b), encoding: fallback };
    } catch {
      return { text: new TextDecoder('latin1').decode(b), encoding: 'latin1' };
    }
  }
}

/** KML/GPX descriptions are often HTML. Reduce to readable plain text (no markup survives). */
export function htmlToText(s) {
  if (typeof s !== 'string') return s;
  if (!/[<&]/.test(s)) return s;
  return s
    .replace(/<\s*(br|\/p|\/div|\/tr|\/li)\s*\/?>/gi, '\n')
    .replace(/<\s*\/t[dh]\s*>/gi, ' ')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
