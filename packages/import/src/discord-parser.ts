import type { Coordinate } from '@tpg-kit/base';
import { extractCoordinates } from '@tpg-kit/geo';

export interface DiscordMessage {
  username: string;
  timestamp: string;
  body: string;
}

export interface ParsedSubmission {
  username: string;
  coordinate: Coordinate;
  rawBody: string;
}

/**
 * Truncate a username at the first Discord badge/decoration. Everything from
 * the badge onward is dropped, since the real name always comes first.
 * Badges detected:
 * - Emoji shortcodes:  :smile:, :crown:
 * - Bracketed badges:  [ADMIN], [MOD]
 * - The literal word "Role"
 */
export function cleanUsername(username: string): string {
  // Earliest match of any badge marker decides where the name ends.
  const badge = /:[^:\s]+:|\[[^\]]*\]|Role icon/i.exec(username);
  const name = (badge ? username.slice(0, badge.index) : username).trim();
  // Fall back to the original if truncation left nothing behind
  return name || username.trim();
}

/**
 * Parse Discord thread text and extract messages
 * Format: "Username — HH:MM AM/PM\nbody text"
 */
export function parseDiscordMessages(text: string): DiscordMessage[] {
  const messages: DiscordMessage[] = [];

  // Regex to match Discord message headers
  // Format: Username (optional newlines) — HH:MM AM/PM
  const headerRegex = /([^\n]+?)(\n\n|) — ([^\n]+)/g;

  const matches: { index: number; username: string; timestamp: string }[] = [];

  let match;
  while ((match = headerRegex.exec(text)) !== null) {
    console.log(`Discord user: ${match[1]}`);
    matches.push({
      index: match.index,
      username: cleanUsername(match[1]),
      timestamp: `${match[3]} ${match[4]}M`,
    });
  }

  // Extract body text between headers
  for (let i = 0; i < matches.length; i++) {
    const current = matches[i];
    const headerEndIndex = text.indexOf('\n', current.index);
    const bodyStartIndex = headerEndIndex + 1;

    let bodyEndIndex: number;
    if (i < matches.length - 1) {
      bodyEndIndex = matches[i + 1].index;
    } else {
      bodyEndIndex = text.length;
    }

    const body = text.slice(bodyStartIndex, bodyEndIndex).trim();

    messages.push({
      username: current.username,
      timestamp: current.timestamp,
      body,
    });
  }

  return messages;
}

/**
 * Extract the first coordinate from text in various formats.
 * Uses extractCoordinates to find coordinates embedded in message bodies.
 * Supports:
 * - Decimal: 43.0830358, -79.0710406
 * - Degree notation: 28.37620° N, 81.54962° W
 * - DMS: 40°42'46"N 74°0'22"W
 * - Google Maps URLs
 * - OpenStreetMap URLs
 * - And many more formats
 */
export function parseCoordinatesFromText(text: string): Coordinate | null {
  const coords = extractCoordinates(text);
  return coords.length > 0 ? coords[0] : null;
}

/**
 * Check if a message body contains an "Image" indicator
 */
export function hasImageIndicator(body: string): boolean {
  // Check for "Image" on its own line or as part of attachment indicator
  return /\bImage\b/i.test(body);
}

/**
 * Extract valid submissions from Discord thread text
 * A valid submission requires:
 * 1. Coordinates (decimal or degree format)
 * 2. An "Image" indicator in the message
 */
export function extractSubmissions(text: string): ParsedSubmission[] {
  const messages = parseDiscordMessages(text);
  const submissions: ParsedSubmission[] = [];

  for (const message of messages) {
    // Check for Image indicator
    console.log(`Extract submission: ${message.username}`);
    console.log(message.body);
    if (!hasImageIndicator(message.body)) {
      continue;
    }
    console.log(`Extraction has image`);

    // Try to extract coordinates
    const coordinate = parseCoordinatesFromText(message.body);
    if (!coordinate) {
      continue;
    }
    console.log(`Extraction has Coordinates`);

    submissions.push({
      username: message.username,
      coordinate,
      rawBody: message.body,
    });
  }

  return submissions;
}

/**
 * Deduplicate submissions by username (keep last submission per user)
 */
export function deduplicateSubmissions(submissions: ParsedSubmission[]): ParsedSubmission[] {
  const userMap = new Map<string, ParsedSubmission>();

  for (const submission of submissions) {
    // Keep the last submission for each user
    userMap.set(submission.username.toLowerCase(), submission);
  }

  return Array.from(userMap.values());
}
