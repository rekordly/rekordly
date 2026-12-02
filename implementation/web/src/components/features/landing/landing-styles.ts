// Shared landing type scale and buttons (reference: 60px / 40px headings,
// -1.3px tracking, 100px-radius pills), in Rekordly's colours.

export const wrap = "mx-auto w-full max-w-[1200px] px-5 sm:px-8";
export const h60 = "text-[42px] leading-[1.1] font-semibold tracking-[-1.3px] sm:text-[60px]";
export const h40 = "text-[32px] leading-[1.1] font-semibold tracking-[-1.3px] sm:text-[40px]";
/** Headings stay solid at the top and soften slightly towards the bottom. */
export const fade = "bg-gradient-to-b from-foreground to-foreground/80 bg-clip-text text-transparent";
export const fadeWhite = "bg-gradient-to-b from-white to-white/85 bg-clip-text text-transparent";
/** Body copy under a heading: lighter colour and weight so it reads as secondary. */
export const lead = "text-[18px] leading-[1.55] font-normal text-muted";
export const pillDark = "inline-flex h-10 items-center gap-1 rounded-full bg-primary px-4 text-[14px] font-medium text-white transition-all hover:-translate-y-px hover:bg-primary-hover";
export const pillLight = "inline-flex h-10 items-center gap-1 rounded-full border border-border bg-surface px-4 text-[14px] font-medium text-foreground transition-transform hover:-translate-y-px";
export const pillGreen = pillDark;
