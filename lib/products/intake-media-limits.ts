import { maximumProductVideoBytes, maximumProductVideoSeconds } from '../media/product-video';

const megabyte = 1024 * 1024;
export const maximumProductImageBytes = 5 * megabyte;
export const maximumProductSubmissionBytes = 47 * megabyte;
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const isProductImageType = (type: string) => imageTypes.has(type);

/** Round up so a file just over the limit never looks like it fits. */
export function productFileSize(bytes: number): string {
  return bytes < megabyte
    ? `${Math.ceil(bytes / 1024)} KB`
    : `${Math.ceil(bytes * 10 / megabyte) / 10} MB`;
}

/** An early check for the seller. The upload still needs a server content check. */
export function productFileIssue(
  file: { size: number; type: string },
  kind: 'photo' | 'video',
): string | null {
  if (!file.size) return `This file is empty. Choose another ${kind}.`;
  if (kind === 'photo' && !isProductImageType(file.type))
    return 'This file is not a supported photo. Choose a JPG, PNG or WebP photo.';
  if (kind === 'video' && file.type !== 'video/mp4')
    return 'This file is not an MP4 video. Save an MP4 copy and choose it.';
  const limit = kind === 'photo' ? maximumProductImageBytes : maximumProductVideoBytes;
  if (file.size > limit)
    return `This ${kind} is ${productFileSize(file.size)}. Choose a ${kind} of ${productFileSize(limit)} or less.`;
  return null;
}

/** Explain known content failures. Leave account, network and retry guidance intact. */
export function productUploadMessage(message: string): string {
  switch (message) {
    case 'The image content does not match its declared type.':
      return 'The photo does not match its file type. Save a new copy as JPG, PNG or WebP.';
    case 'The product photo could not be safely decoded.':
      return 'We could not open this photo. Save a smaller JPG copy or choose another photo.';
    case 'Use a valid nonanimated photo with at most 20 million pixels and 8,000 pixels per side.':
      return 'Choose a still photo. Resize it to 20 million pixels or less, with no side over 8,000 pixels.';
    case 'The display photo exceeds the 5 MB limit.':
      return 'The photo is too large to display. Resize it and choose the smaller copy.';
    case 'Product video must be 60 seconds or shorter.':
      return `This video is too long. Trim it to ${maximumProductVideoSeconds} seconds or less.`;
    case 'The MP4 container or video-track metadata is invalid or incomplete.':
      return 'We could not read this video. Save a new MP4 copy or choose another video.';
    default:
      return message;
  }
}

export type ProductMediaLimitIssue = {
  code: 'product_video_count' | 'product_media_total';
  message: string;
};

/** Count only the files attached to this version, not the whole upload history. */
export function productMediaLimitIssue(
  files: readonly { sizeBytes: number; mimeType: string }[],
): ProductMediaLimitIssue | null {
  let bytes = 0;
  let videos = 0;
  for (const file of files) {
    bytes += file.sizeBytes;
    if (file.mimeType === 'video/mp4') videos++;
  }
  if (videos > 1) {
    return {
      code: 'product_video_count',
      message: `You have ${videos} videos. Open Photos and remove the extra videos. You can keep one.`,
    };
  }
  if (bytes > maximumProductSubmissionBytes) {
    const excess = bytes - maximumProductSubmissionBytes;
    return {
      code: 'product_media_total',
      message: `Your files total ${productFileSize(bytes)}, more than ${productFileSize(maximumProductSubmissionBytes)}. Open Photos and remove or shrink files to save ${productFileSize(excess)}.`,
    };
  }
  return null;
}
