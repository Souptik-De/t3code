import { joinPath } from "@t3tools/shared/fileLinks";

export const SKETCH_RELATIVE_PATH = "firmware/sketch.ino";

/** arduino-cli runs on the server host, so it needs the host path, not the workspace-relative one. */
export function sketchAbsolutePath(cwd: string): string {
  return joinPath(cwd, SKETCH_RELATIVE_PATH, cwd.includes("\\") ? "\\" : "/");
}

/** Small sketch offered when the workspace has no file yet; code and file paths stay English. */
export function defaultBlinkSketch(board: string | undefined): string {
  return `// Blink for ${board?.trim() || "Arduino board"}
// Edit this file directly or ask the agent to change it.

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
`;
}
