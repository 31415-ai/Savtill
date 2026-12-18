import { encodeImage, type ImageTask } from './codec';

self.onmessage = ({ ports }: MessageEvent) => {
  const [port] = ports;
  port.onmessage = async ({ data }: MessageEvent<ImageTask>) => {
    try {
      const jpeg = await encodeImage(data);
      port.postMessage(jpeg);
    } catch {
      port.postMessage(null);
    } finally {
      port.close();
    }
  };
};
