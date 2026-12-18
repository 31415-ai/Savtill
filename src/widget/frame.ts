import library from './study.js?raw';
import scene from './scene.js?raw';
import base from './study.css?raw';
import presentation from './scene.css?raw';
import type { StudyScene } from './spec';

export const studyScript = library + '\n' + scene;
export const studyCss = base + '\n' + presentation;

function base64(text: string) {
  let binary = '';
  for (const byte of new TextEncoder().encode(text))
    binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function studyDocument(scene: StudyScene) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>${studyCss}</style></head><body>
<main data-scene="${base64(JSON.stringify(scene))}">
<div id="plot"></div>
<dl id="controls">
<div><dt id="x-label"></dt><dd id="input"></dd></div>
<div id="secondary" hidden><dt id="z-label"></dt><dd id="parameter"></dd></div>
</dl>
<dl id="result"><div><dt id="y-label"></dt><dd id="output" aria-live="polite"></dd></div></dl>
</main><script>${studyScript}</script></body></html>`;
}
