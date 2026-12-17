import { describe, expect, it } from "vitest";
import { insideCodeBuddy } from "./hostKind";

describe("insideCodeBuddy", () => {
  it("recognises CodeBuddy by product name, URI scheme or application folder", () => {
    expect(insideCodeBuddy({ appName: "CodeBuddy CN" })).toBe(true);
    expect(insideCodeBuddy({ uriScheme: "codebuddycn" })).toBe(true);
    expect(insideCodeBuddy({ appRoot: "/usr/share/buddycn/resources/app" })).toBe(true);
  });

  it("is false in VS Code and other hosts", () => {
    expect(
      insideCodeBuddy({
        appName: "Visual Studio Code",
        uriScheme: "vscode",
        appRoot: "/usr/share/code/resources/app",
      }),
    ).toBe(false);
    expect(insideCodeBuddy({})).toBe(false);
  });
});
