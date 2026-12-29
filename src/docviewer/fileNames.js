/** Pure filename helpers shared by the app shell and PDF tools (no heavy imports). */

/** Keep the original extension and reject path separators / illegal characters. */
export function validRename(name, original) {
  const ext = String(original || '').match(/\.[^.]+$/)?.[0] || '';
  let value = String(name || '').trim();
  if (ext && value.toLowerCase().endsWith(ext.toLowerCase())) value = value.slice(0, -ext.length).trim();
  if (!value || /[<>:"/\\|?*\u0000-\u001f]/.test(value) || /^\.+$/.test(value)) throw new Error('Enter a valid file name.');
  if (value.length > 180) throw new Error('File name is too long.');
  return value + ext;
}
