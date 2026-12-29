export const categories = [
  { id: 'all', labelKey: 'cat.all', icon: 'all', tint: 'cyan' },
  { id: 'pdf', labelKey: 'cat.pdf', icon: 'pdf', tint: 'red' },
  { id: 'word', labelKey: 'cat.word', icon: 'word', tint: 'blue' },
  { id: 'excel', labelKey: 'cat.excel', icon: 'excel', tint: 'green' },
  { id: 'ppt', labelKey: 'cat.ppt', icon: 'ppt', tint: 'orange' },
  { id: 'txt', labelKey: 'cat.txt', icon: 'txt', tint: 'slate' },
  { id: 'directories', labelKey: 'cat.directories', icon: 'directories', tint: 'purple' },
  { id: 'starred', labelKey: 'cat.starred', icon: 'favorites', tint: 'gold' },
];

export const createTools = [
  { id: 'image-pdf', labelKey: 'tool.image-pdf' },
  { id: 'scan-pdf', labelKey: 'tool.scan-pdf' },
  { id: 'create-pdf', labelKey: 'tool.create-pdf' },
  { id: 'create-txt', labelKey: 'tool.create-txt' },
  { id: 'pdf-word', labelKey: 'tool.pdf-word' },
  { id: 'word-pdf', labelKey: 'tool.word-pdf' },
  { id: 'pdf-image', labelKey: 'tool.pdf-image' },
  { id: 'ppt-pdf', labelKey: 'tool.ppt-pdf' },
];

export const editTools = [
  { id: 'annotate', labelKey: 'tool.annotate' },
  { id: 'fill-sign', labelKey: 'tool.fill-sign' },
  { id: 'merge', labelKey: 'tool.merge' },
  { id: 'split', labelKey: 'tool.split' },
  { id: 'manage-pages', labelKey: 'tool.manage-pages' },
  { id: 'compress', labelKey: 'tool.compress' },
  { id: 'protect', labelKey: 'tool.protect' },
  { id: 'unlock', labelKey: 'tool.unlock' },
  { id: 'recycle', labelKey: 'tool.recycle' },
];

/** Preview-only tools show an info sheet before opening the file picker. */
export const toolInfo = {
  'pdf-word': { accept: '.pdf' },
  'pdf-image': { accept: '.pdf' },
  'ppt-pdf': { accept: '.ppt,.pptx' },
  annotate: { accept: '.pdf' },
  'fill-sign': { accept: '.pdf' },
  'edit-text': { accept: '.pdf' },
  split: { accept: '.pdf' },
  'manage-pages': { accept: '.pdf' },
  compress: { accept: '.pdf' },
};

export const toolTitleKey = (id) => `tool.${id}`;
export const toolDescriptionKey = (id) => `toolInfo.${id}.desc`;
export const toolCtaKey = (accept) => (accept === '.pdf' ? 'common.choosePdf' : 'common.chooseFile');
