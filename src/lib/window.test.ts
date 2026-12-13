import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  destroy: vi.fn(),
  hide: vi.fn(),
  minimize: vi.fn(),
  toggleMaximize: vi.fn(),
  close: vi.fn(),
  message: vi.fn(),
  ask: vi.fn(),
  logWebviewError: vi.fn(),
  getCurrentWindow: vi.fn(),
  listen: vi.fn(),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: mocks.getCurrentWindow,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: mocks.listen,
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  message: mocks.message,
  ask: mocks.ask,
}));

vi.mock("./runtime", () => ({
  isTauriRuntime: () => true,
}));

vi.mock("./shell", () => ({
  logWebviewError: mocks.logWebviewError,
}));

import { finishWindowClose, listenForQuickLookError, performWindowAction } from "./window";
import capabilities from "../../src-tauri/capabilities/default.json";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentWindow.mockReturnValue({
    label: "main",
    destroy: mocks.destroy,
    hide: mocks.hide,
    minimize: mocks.minimize,
    toggleMaximize: mocks.toggleMaximize,
    close: mocks.close,
  });
  mocks.message.mockResolvedValue(undefined);
  mocks.logWebviewError.mockResolvedValue(undefined);
});

describe("finishWindowClose", () => {
  it("destroys without hiding when \"Run in background\" is disabled", async () => {
    await expect(finishWindowClose(false)).resolves.toBeUndefined();
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
    expect(mocks.hide).not.toHaveBeenCalled();
  });

  it("hides without destroying when \"Run in background\" is enabled", async () => {
    await expect(finishWindowClose(true)).resolves.toBeUndefined();
    expect(mocks.hide).toHaveBeenCalledTimes(1);
    expect(mocks.destroy).not.toHaveBeenCalled();
  });

  it("surfaces a destroy failure with an error dialog and still resolves", async () => {
    mocks.destroy.mockRejectedValueOnce(new Error("permission denied"));

    await expect(finishWindowClose(false)).resolves.toBeUndefined();
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
    expect(mocks.message).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ kind: "error" })
    );
    expect(mocks.logWebviewError).toHaveBeenCalled();
  });
});

describe("performWindowAction", () => {
  it("closes through close() on success", async () => {
    await expect(performWindowAction("close")).resolves.toBeUndefined();
    expect(mocks.close).toHaveBeenCalledTimes(1);
    expect(mocks.message).not.toHaveBeenCalled();
  });

  it("surfaces a close failure with an error dialog and still resolves", async () => {
    mocks.close.mockRejectedValueOnce(new Error("permission denied"));

    await expect(performWindowAction("close")).resolves.toBeUndefined();
    expect(mocks.message).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ kind: "error" })
    );
  });
});

describe("listenForQuickLookError", () => {
  it("forwards the Rust { message } payload to the callback", async () => {
    type ErrorHandler = (event: { payload: { message: string } }) => void;
    let handler: ErrorHandler | undefined;
    mocks.listen.mockImplementationOnce((_event: string, callback: ErrorHandler) => {
      handler = callback;
      return Promise.resolve(() => undefined);
    });

    const onError = vi.fn();
    const unlisten = await listenForQuickLookError(onError);

    expect(mocks.listen).toHaveBeenCalledWith("rmd://quicklook-error", expect.any(Function));
    handler?.({ payload: { message: "Could not open note.md" } });
    expect(onError).toHaveBeenCalledWith("Could not open note.md");
    unlisten();
  });
});

describe("default capability permissions", () => {
  it("grants both window close and destroy", () => {
    expect(capabilities.permissions).toContain("core:window:allow-close");
    expect(capabilities.permissions).toContain("core:window:allow-destroy");
  });
});
