import { joinPath } from "@t3tools/shared/fileLinks";

/** arduino-cli needs the sketch's main .ino to match its folder name. */
export const SKETCH_DIRECTORY = "firmware";
export const SKETCH_PRIMARY_FILE = "firmware.ino";
export const SKETCH_RELATIVE_PATH = `${SKETCH_DIRECTORY}/${SKETCH_PRIMARY_FILE}`;

/** Files the sketch editor offers; Arduino compiles every .ino in the folder. */
export const SKETCH_FILE_EXTENSIONS = [".ino", ".h", ".hpp", ".c", ".cpp"] as const;

export function isSketchFile(name: string): boolean {
  const lower = name.toLowerCase();
  return SKETCH_FILE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/** arduino-cli runs on the server host, so it needs the host path, not the workspace-relative one. */
export function sketchAbsolutePath(cwd: string): string {
  return joinPath(cwd, SKETCH_RELATIVE_PATH, cwd.includes("\\") ? "\\" : "/");
}

/** The sketch folder is the compile unit once a sketch has more than one file. */
export function sketchFolderAbsolutePath(cwd: string): string {
  return joinPath(cwd, SKETCH_DIRECTORY, cwd.includes("\\") ? "\\" : "/");
}

export function sketchFileRelativePath(name: string): string {
  return `${SKETCH_DIRECTORY}/${name}`;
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

export type SketchTokenKind =
  | "plain"
  | "comment"
  | "string"
  | "number"
  | "keyword"
  | "type"
  | "preprocessor"
  | "function";

export interface SketchToken {
  readonly text: string;
  readonly kind: SketchTokenKind;
}

const KEYWORDS = new Set([
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "default",
  "break",
  "continue",
  "return",
  "goto",
  "void",
  "const",
  "static",
  "volatile",
  "unsigned",
  "signed",
  "struct",
  "class",
  "enum",
  "namespace",
  "using",
  "template",
  "typename",
  "true",
  "false",
  "nullptr",
  "new",
  "delete",
  "sizeof",
  "extern",
  "inline",
  "public",
  "private",
  "protected",
  "virtual",
  "override",
  "HIGH",
  "LOW",
  "INPUT",
  "OUTPUT",
  "INPUT_PULLUP",
  "LED_BUILTIN",
  "define",
  "include",
  "ifdef",
  "ifndef",
  "endif",
  "pragma",
  "elif",
  "undef",
]);
const TYPES = new Set([
  "int",
  "char",
  "float",
  "double",
  "long",
  "short",
  "bool",
  "boolean",
  "byte",
  "word",
  "uint8_t",
  "uint16_t",
  "uint32_t",
  "uint64_t",
  "int8_t",
  "int16_t",
  "int32_t",
  "int64_t",
  "size_t",
  "String",
  "auto",
  "wchar_t",
]);

const isIdentStart = (char: string) => /[A-Za-z_]/.test(char);
const isIdent = (char: string) => /[A-Za-z0-9_]/.test(char);
const isDigit = (char: string) => /[0-9]/.test(char);

/**
 * Tokenizes C/C++ for the sketch editor's highlight layer. It is a display aid, not a parser:
 * comments, strings and the Arduino keyword/type sets are recognized; everything else stays plain.
 */
export function highlightSketch(source: string): ReadonlyArray<ReadonlyArray<SketchToken>> {
  const lines = source.split("\n");
  const highlighted: SketchToken[][] = [];
  let inBlockComment = false;

  for (const line of lines) {
    const tokens: SketchToken[] = [];
    const push = (text: string, kind: SketchTokenKind) => {
      if (text.length === 0) return;
      const last = tokens[tokens.length - 1];
      if (last !== undefined && last.kind === kind) {
        tokens[tokens.length - 1] = { text: last.text + text, kind };
      } else {
        tokens.push({ text, kind });
      }
    };
    let index = 0;
    if (inBlockComment) {
      const end = line.indexOf("*/");
      if (end < 0) {
        push(line, "comment");
        highlighted.push(tokens);
        continue;
      }
      push(line.slice(0, end + 2), "comment");
      index = end + 2;
      inBlockComment = false;
    }
    if (line.slice(index).trimStart().startsWith("#")) {
      // A directive runs to the end of the line, except for a trailing // comment.
      const commentAt = line.indexOf("//", index);
      const directive = commentAt < 0 ? line.slice(index) : line.slice(index, commentAt);
      push(directive, "preprocessor");
      if (commentAt >= 0) push(line.slice(commentAt), "comment");
      highlighted.push(tokens);
      continue;
    }
    while (index < line.length) {
      const char = line[index]!;
      if (char === "/" && line[index + 1] === "/") {
        push(line.slice(index), "comment");
        break;
      }
      if (char === "/" && line[index + 1] === "*") {
        const end = line.indexOf("*/", index + 2);
        if (end < 0) {
          push(line.slice(index), "comment");
          inBlockComment = true;
          break;
        }
        push(line.slice(index, end + 2), "comment");
        index = end + 2;
        continue;
      }
      if (char === '"' || char === "'") {
        let end = index + 1;
        while (end < line.length) {
          if (line[end] === "\\") {
            end += 2;
            continue;
          }
          if (line[end] === char) {
            end++;
            break;
          }
          end++;
        }
        push(line.slice(index, end), "string");
        index = end;
        continue;
      }
      if (isDigit(char)) {
        let end = index + 1;
        while (end < line.length && /[0-9A-Fa-fxX._]/.test(line[end]!)) end++;
        push(line.slice(index, end), "number");
        index = end;
        continue;
      }
      if (isIdentStart(char)) {
        let end = index + 1;
        while (end < line.length && isIdent(line[end]!)) end++;
        const word = line.slice(index, end);
        const rest = line.slice(end).trimStart();
        const kind: SketchTokenKind = KEYWORDS.has(word)
          ? "keyword"
          : TYPES.has(word)
            ? "type"
            : rest.startsWith("(")
              ? "function"
              : "plain";
        push(word, kind);
        index = end;
        continue;
      }
      push(char, "plain");
      index++;
    }
    highlighted.push(tokens);
  }
  return highlighted;
}
