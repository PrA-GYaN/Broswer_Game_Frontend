/**
 * Takes tokens out of a text for error reports. The Colyseus SDK puts the game token in the
 * address of its WebSocket (`_authToken`), and a browser may quote that address in an error.
 */
export function redactTokens(text: string): string {
  return text.replace(/((?:_authToken|reconnectionToken|sessionId)=)[^&\s"'\\]+/g, "$1[removed]").replace(/(Bearer\s+)[^\s"'\\]+/gi, "$1[removed]");
}
