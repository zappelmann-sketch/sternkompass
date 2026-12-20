import { findLightPoints, recognizeSky } from './erkennung.mjs';

self.onmessage = ({ data: { image, context } }) => {
  const { sum, count, width, height } = image;
  for (let i = 0; i < sum.length; i++) sum[i] /= count;
  const points = findLightPoints(sum, width, height);
  self.postMessage(recognizeSky(points, { ...context, width, height }));
};
