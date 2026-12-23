export function canReadDesktopDemoArchive(actor: {guest?: boolean}, method: string) {
  return method === "GET" && actor.guest === false && process.env.AGROMAX_DESKTOP_LOCAL === "1"
    && !process.env.VERCEL && !process.env.AGROMAX_DATABASE_URL && !process.env.DATABASE_URL;
}
