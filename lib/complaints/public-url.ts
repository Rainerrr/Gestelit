// Origin printed in the poster QR code. PUBLIC_APP_URL wins when set (staging
// sets its own); production falls back to the Render URL; local development
// uses the host the admin is browsing.

export const resolveComplaintsOrigin = (env: {
  nodeEnv?: string;
  publicAppUrl?: string;
  renderExternalUrl?: string;
  host?: string | null;
}) => {
  const configured =
    env.publicAppUrl?.trim() ||
    (env.nodeEnv === "production"
      ? env.renderExternalUrl?.trim() || "https://gestelit.onrender.com"
      : "");
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // fall through to the request host
    }
  }
  const host = env.host && /^[a-z0-9.:-]+$/i.test(env.host) ? env.host : "localhost:3000";
  return `http://${host}`;
};

export const complaintsFormUrl = (origin: string) => `${origin}/complaints`;
