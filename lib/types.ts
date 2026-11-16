export type Stream = {
  url: string;
  label: string;
  width: number | null;
  height: number | null;
  size: number | null;
  /** kbps */
  vbr: number | null;
  /** kbps */
  abr: number | null;
};

export type Resolved = {
  title: string;
  artist: string;
  postId: string;
  thumbnail: string | null;
  /** seconds */
  duration: number | null;
  resolutions: Stream[];
};
