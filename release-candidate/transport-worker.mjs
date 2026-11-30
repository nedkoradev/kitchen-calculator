import {solveTransport} from './transport-lab.mjs';

self.onmessage = ({data: {panels, area, deep}}) => {
  const started = performance.now();
  try {
    const result = solveTransport(panels, area, deep);
    self.postMessage({result, elapsedMs: performance.now() - started});
  } catch {
    self.postMessage({failed: true});
  }
};
