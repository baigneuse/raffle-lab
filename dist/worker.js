import { monteCarlo } from "./engine.js";
self.onmessage = ({ data }) => {
  try {
    self.postMessage({
      results: data.configs.map((c) => ({
        ...monteCarlo(c, data.options),
        model: c.model,
        p: c.p,
      })),
    });
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
