import { civilIdPhotoPath, civilIdPreviewUrl } from './civil-id-photo';

describe('civilIdPhotoPath', () => {
  it('keeps a key that is already under photos/', () => {
    expect(civilIdPhotoPath('photos/civil-front.png')).toBe('photos/civil-front.png');
  });

  it('reads a bare key and a back-only key from photos/', () => {
    expect(civilIdPhotoPath('staff-bare-front.png')).toBe('photos/staff-bare-front.png');
    expect(civilIdPhotoPath('candidate-civil-id/back.png')).toBe('photos/back.png');
  });

  it('keeps a nested stored key under photos/', () => {
    expect(civilIdPhotoPath('nested/qa-front.png')).toBe('photos/nested/qa-front.png');
  });

  it('shows the selected upload before Save and the permanent file afterwards', () => {
    expect(civilIdPreviewUrl({
      value: 'replaced-front.png',
      pendingKey: 'replaced-front.png',
      pendingPublicUrl: 'http://127.0.0.1:22180/replaced-front.png',
      permanentBase: 'http://127.0.0.1:22180/',
    })).toBe('http://127.0.0.1:22180/replaced-front.png');

    expect(civilIdPreviewUrl({
      value: 'nested/qa-front.png',
      permanentBase: 'http://127.0.0.1:22180/',
    })).toBe('http://127.0.0.1:22180/photos/nested/qa-front.png');
  });

  it('returns nothing when that side is empty', () => {
    expect(civilIdPhotoPath(null)).toBe('');
    expect(civilIdPhotoPath('')).toBe('');
  });
});
