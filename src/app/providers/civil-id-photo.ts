/**
 * Permanent object path for a Civil ID side.
 * A key that already starts with photos/ is used as stored. Any other stored
 * key is read from photos/ using its file name, matching the backend reader.
 */
export function civilIdPhotoPath(value: string | null | undefined): string {
  const key = (value || '').trim().replace(/^\/+/, '');
  if (!key) {
    return '';
  }
  if (key.indexOf('photos/') === 0) {
    return key;
  }
  if (key.indexOf('candidate-civil-id/') === 0) {
    const base = key.slice('candidate-civil-id/'.length).split('/').pop() || '';
    return base ? 'photos/' + base : '';
  }
  return 'photos/' + key;
}

/**
 * A file chosen in this edit is previewed from its own public address.
 * A stored key, including a nested one, is read from the permanent photos path.
 */
export function civilIdPreviewUrl(options: {
  value: string | null | undefined;
  pendingKey?: string | null;
  pendingPublicUrl?: string | null;
  permanentBase: string;
}): string {
  if (options.pendingPublicUrl && options.pendingKey && options.value === options.pendingKey) {
    return options.pendingPublicUrl;
  }
  const path = civilIdPhotoPath(options.value);
  if (!path) {
    return '';
  }
  const base = options.permanentBase.endsWith('/') ? options.permanentBase : options.permanentBase + '/';
  return base + path;
}
