import { extname } from 'node:path';
import type { SourceKind } from '../types';

const formats: Record<string, SourceKind> = {
  pdf: 'paper',
  txt: 'document',
  md: 'document',
  markdown: 'document',
  csv: 'document',
  tsv: 'document',
  docx: 'document',
  vtt: 'document',
  srt: 'document',
  json: 'document',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  wav: 'audio',
  mp3: 'audio',
  m4a: 'audio',
  aac: 'audio',
  flac: 'audio',
  ogg: 'audio',
  opus: 'audio',
  mp4: 'video',
  mov: 'video',
  webm: 'video',
  mkv: 'video',
  m4v: 'video',
};
export const fileExtensions = Object.keys(formats);
export function extension(name: string) {
  return extname(name).slice(1).toLowerCase();
}

export function fileKind(ext: string) {
  return Object.hasOwn(formats, ext) ? formats[ext] : undefined;
}

export function isAttachmentId(value: string) {
  const match = /^file-[a-f0-9-]{36}(?:\.([a-z0-9]+))?$/.exec(value);
  return !!match && (!match[1] || !!fileKind(match[1]));
}
