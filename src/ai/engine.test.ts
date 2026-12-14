import { describe, expect, it } from "vitest";
import { initialEngine } from "./engine";

describe("the engine a page starts with", () => {
  it("is the build's own engine unless the local server was chosen", () => {
    expect(initialEngine({}, true)).toBe("browser");
    expect(initialEngine({ engine: "server" }, true)).toBe("server");
    expect(initialEngine({ engine: "browser" }, true)).toBe("browser");
  });

  it("is the local server in a build that carries no engine, whatever was stored", () => {
    // A release build: the stored choice may come from a dev or local build
    // on the same origin, and "browser" would point at nothing.
    expect(initialEngine({}, false)).toBe("server");
    expect(initialEngine({ engine: "browser" }, false)).toBe("server");
  });

  it("keeps a remote service only where a host can carry one", () => {
    expect(initialEngine({ engine: "remote" }, true, true)).toBe("remote");
    // The same storage read in a plain browser tab: no host, no remote.
    expect(initialEngine({ engine: "remote" }, true, false)).toBe("browser");
    expect(initialEngine({ engine: "remote" }, false, false)).toBe("server");
  });

  it("keeps the CodeBuddy session only where the host carries ACP", () => {
    expect(initialEngine({ engine: "codebuddy" }, true, false, true)).toBe("codebuddy");
    // A plain browser tab, or a host that only has HTTP connections.
    expect(initialEngine({ engine: "codebuddy" }, true, true, false)).toBe("browser");
  });

  it("keeps the OpenCode session only where the host carries ACP", () => {
    expect(initialEngine({ engine: "opencode" }, true, false, true, true)).toBe("opencode");
    expect(initialEngine({ engine: "opencode" }, true, true, true, false)).toBe("browser");
  });

  it("treats a stored value it does not know as the default", () => {
    expect(initialEngine({ engine: "cloud" as never }, true)).toBe("browser");
  });
});
