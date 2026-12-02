/**
 * Uploaded images (#10, SEC-9, DATA-9): the accepted types, the stored names `<uuid>.<ext>`, and the path a log's
 * image carries in its `url` (`/uploads/<id>.<ext>`). Shared by the server and the write form.
 */

/** The accepted image types by stored extension (SEC-9: never SVG). */
export const UPLOAD_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
} as const;

export type UploadExtension = keyof typeof UPLOAD_TYPES;
export type UploadMimeType = (typeof UPLOAD_TYPES)[UploadExtension];

/** The largest image the app ever accepts (SEC-9); `uploads.maxImageBytes` can only lower it. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** The `accept` attribute of the file input. */
export const UPLOAD_ACCEPT = Object.values(UPLOAD_TYPES).join(',');

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';

/** A stored upload's file name (DATA-9). */
export const STORED_UPLOAD_NAME = new RegExp(`^(${UUID})\\.(png|jpg|webp|gif)$`);

/** The path of an upload on this app, as a log's image `url` holds it. */
export const uploadPath = (id: string, extension: UploadExtension) => `/uploads/${id}.${extension}`;

/** The upload an image `url` points at, or null for any other URL. */
export function parseUploadUrl(url: string): { id: string; extension: UploadExtension } | null {
  if (!url.startsWith('/uploads/')) return null;
  const match = STORED_UPLOAD_NAME.exec(url.slice('/uploads/'.length));
  return match ? { id: match[1], extension: match[2] as UploadExtension } : null;
}

/** The stored extensions a file name may have for a detected type (`photo.jpeg` is a JPEG). */
export const FILE_EXTENSIONS: Record<UploadExtension, readonly string[]> = {
  png: ['png'],
  jpg: ['jpg', 'jpeg', 'jfif'],
  webp: ['webp'],
  gif: ['gif'],
};
