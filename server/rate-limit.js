/** Small fixed-window limiter. Per instance only, enough to stop one user draining the free quota. */
export function rateLimit({ windowMs = 10 * 60 * 1000, max = 12 } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.ip;
    const entry = hits.get(key);
    if (!entry || now - entry.start > windowMs) hits.set(key, { start: now, count: 1 });
    else if (++entry.count > max) {
      res.set("Retry-After", String(Math.ceil((entry.start + windowMs - now) / 1000)));
      return res.status(429).json({ error: "Too many requests. Please wait a few minutes and try again." });
    }
    next();
  };
}
