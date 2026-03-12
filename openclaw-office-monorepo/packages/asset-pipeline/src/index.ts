export type CharacterSpriteSpec = {
  /** Public URL path within the hosting app. */
  url: string;
  /** Frame width/height in pixels. */
  frameWidth: number;
  frameHeight: number;
  /** Optional list of named animations and their frame indices. */
  animations?: Record<string, number[]>;
};

/**
 * Placeholder manifest for Pixel Agents characters.
 *
 * NOTE: Pixel Agents uses multiple character sheets and palette swaps. For MVP we will
 * reference the existing Agent Town 48x48 character sheets.
 * Pixel Agents sheets can be added later via a build step that exports a manifest.
 */
export const DEFAULT_CHARACTER_MANIFEST: Record<string, CharacterSpriteSpec> = {
  premade_01: {
    url: "/characters/Premade_Character_48x48_01.png",
    frameWidth: 48,
    frameHeight: 48,
  },
  premade_02: {
    url: "/characters/Premade_Character_48x48_02.png",
    frameWidth: 48,
    frameHeight: 48,
  },
};
