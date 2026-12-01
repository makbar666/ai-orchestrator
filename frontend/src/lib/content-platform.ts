export const contentPlatformOptions = [
  { value: "instagram_post", label: "Posting Instagram", format: "Instagram Caption" },
  { value: "instagram_carousel", label: "Carousel Instagram", format: "Instagram Carousel" },
  { value: "website_article", label: "Artikel Website", format: "Blog Article" },
  { value: "tiktok_video", label: "Video TikTok", format: "Short Video Script" },
  { value: "facebook_post", label: "Posting Facebook", format: "Facebook Post" },
  { value: "linkedin_post", label: "Posting LinkedIn", format: "LinkedIn Post" },
  { value: "other", label: "Lainnya", format: "" },
] as const;

export type ContentPlatform = (typeof contentPlatformOptions)[number]["value"];

export function contentPlatformLabel(value?: string): string {
  return contentPlatformOptions.find((option) => option.value === value)?.label || "Belum ditentukan";
}

export function contentFormatForPlatform(value?: string): string | undefined {
  return contentPlatformOptions.find((option) => option.value === value)?.format || undefined;
}
