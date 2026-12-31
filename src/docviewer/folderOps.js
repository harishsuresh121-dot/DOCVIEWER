// Pure JS folder management helpers (nested folders, circular-move protection,
// accurate recursive stats, duplicate-safe copy naming, Tamil/Unicode names).

export const FOLDER_COLORS = [
  { id: 'orange', label: 'Orange', hex: '#FF6500' },
  { id: 'blue', label: 'Blue', hex: '#3B82F6' },
  { id: 'green', label: 'Green', hex: '#22C55E' },
  { id: 'purple', label: 'Purple', hex: '#8B5CF6' },
  { id: 'red', label: 'Red', hex: '#EF4444' },
  { id: 'gold', label: 'Gold', hex: '#F59E0B' },
];

export function folderColorHex(colorId) {
  return FOLDER_COLORS.find((c) => c.id === colorId)?.hex || '#FF6500';
}

const INVALID_FOLDER_CHARS = /[\\/:*?"<>|\u0000-\u001F]/;

export function validateFolderName(raw, existingFolders = [], { parentId = null, excludeId = null } = {}) {
  const name = String(raw || '').trim();
  if (!name) return { ok: false, error: 'Enter a folder name.' };
  if (name.length > 80) return { ok: false, error: 'Folder name must be 80 characters or fewer.' };
  if (INVALID_FOLDER_CHARS.test(name)) return { ok: false, error: 'Folder name contains invalid characters.' };
  const duplicate = existingFolders.some(
    (f) =>
      f.id !== excludeId &&
      (f.parentId || null) === (parentId || null) &&
      f.name.toLowerCase() === name.toLowerCase(),
  );
  if (duplicate) return { ok: false, error: 'A folder with this name already exists here.' };
  return { ok: true, name };
}

/** Build ordered breadcrumb path from root to folderId. */
export function getFolderPath(folderId, folders = []) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const chain = [];
  const seen = new Set();
  let curId = folderId || null;
  while (curId && byId.has(curId) && !seen.has(curId)) {
    seen.add(curId);
    const f = byId.get(curId);
    chain.unshift(f);
    curId = f.parentId || null;
  }
  return chain;
}

export function getFolderPathString(folderId, folders = []) {
  const path = getFolderPath(folderId, folders);
  return path.length ? path.map((f) => f.name).join(' / ') : 'Library Root';
}

/** Returns true if candidateParentId is folderId itself or a descendant of folderId. */
export function isDescendantFolder(candidateParentId, folderId, folders = []) {
  if (!candidateParentId || !folderId) return false;
  if (candidateParentId === folderId) return true;
  const byId = new Map(folders.map((f) => [f.id, f]));
  const seen = new Set();
  let cur = candidateParentId;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const f = byId.get(cur);
    if (!f) return false;
    if (f.parentId === folderId) return true;
    cur = f.parentId || null;
  }
  return false;
}

/** Collect folderId plus all descendant subfolder IDs. */
export function collectSubtreeFolderIds(folderId, folders = []) {
  const ids = new Set([folderId]);
  let added = true;
  while (added) {
    added = false;
    for (const f of folders) {
      if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) {
        ids.add(f.id);
        added = true;
      }
    }
  }
  return [...ids];
}

/** Accurate direct & recursive folder stats (file count, subfolder count, total bytes). */
export function getFolderStats(folderId, folders = [], files = []) {
  const subtree = new Set(collectSubtreeFolderIds(folderId, folders));
  let fileCount = 0;
  let totalBytes = 0;
  for (const file of files) {
    if (file.folderId && subtree.has(file.folderId)) {
      fileCount += 1;
      totalBytes += Number(file.size) || 0;
    }
  }
  const directSubfolders = folders.filter((f) => (f.parentId || null) === folderId).length;
  return {
    fileCount,
    subfolderCount: subtree.size - 1,
    directSubfolders,
    totalBytes,
  };
}

/** Generate collision-free copy filename (Assignment.pdf -> Assignment (1).pdf). */
export function resolveCopyName(name, existingNames = []) {
  const clean = String(name || 'document').trim() || 'document';
  const lower = new Set(existingNames.map((n) => String(n || '').toLowerCase()));
  if (!lower.has(clean.toLowerCase())) return clean;
  const dot = clean.lastIndexOf('.');
  const stem = dot > 0 ? clean.slice(0, dot) : clean;
  const ext = dot > 0 ? clean.slice(dot) : '';
  for (let i = 1; i <= 999; i += 1) {
    const candidate = `${stem} (${i})${ext}`;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
  return `${stem}_${Date.now()}${ext}`;
}
