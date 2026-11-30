// @vitest-environment jsdom
import { TRPCClientError } from "@trpc/client";
import type { OauthConsentOutcome, OauthConsentRequest } from "@vega/shared";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectPage } from "../ConnectPage";

const mocks = vi.hoisted(() => ({
  authUid: "owner" as string | null,
  getRequest: vi.fn<(input: { id: string }) => Promise<unknown>>(),
  approve: vi.fn<(input: unknown) => Promise<unknown>>(),
  deny: vi.fn<(input: unknown) => Promise<unknown>>(),
  leaveForUrl: vi.fn<(url: string) => void>(),
}));

vi.mock("@/core/persistence/trpc-client", () => ({
  getTrpcClient: () => ({
    oauth: {
      getRequest: { query: mocks.getRequest },
      approve: { mutate: mocks.approve },
      deny: { mutate: mocks.deny },
    },
  }),
}));
vi.mock("@/core/store", () => ({
  useStore: (select: (state: { authUid: string | null }) => unknown) =>
    select({ authUid: mocks.authUid }),
}));
vi.mock("@/core/auth", () => ({ firebaseEnabled: true }));
vi.mock("@/app/AuthForm", () => ({
  AuthForm: () => createElement("form", { "aria-label": "Sign in" }),
}));
vi.mock("../leave-page", () => ({ leaveForUrl: mocks.leaveForUrl }));

const claudeCodeRequest: OauthConsentRequest = {
  clientName: "Claude Code",
  clientHost: "claude.ai",
  redirectHost: "localhost:53124",
  requestedScope: "write",
};
const approved: OauthConsentOutcome = {
  redirectUrl: "http://localhost:53124/callback?code=c&state=s&iss=https%3A%2F%2Fapi.vega.example",
};

function buildNotFound(): TRPCClientError<never> {
  return Object.assign(new TRPCClientError<never>("authorization request expired or unknown"), {
    data: { code: "NOT_FOUND" },
  });
}

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement;
let root: Root;

const settle = async () => {
  await act(async () => {
    for (let pass = 0; pass < 6; pass += 1) await Promise.resolve();
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
};

async function renderPage(search = "?request=req_1") {
  await act(async () => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [`/connect${search}`] },
        createElement(ConnectPage),
      ),
    );
  });
  await settle();
}

const findButton = (name: string) =>
  [...container.querySelectorAll("button")].find((button) => button.textContent?.trim() === name);

function requireButton(name: string): HTMLButtonElement {
  const button = findButton(name);
  if (!button) throw new Error(`no ${name} button`);
  return button;
}

async function pressWithKeyboard(button: HTMLButtonElement, key: "Enter" | " ") {
  await act(async () => {
    button.focus();
    button.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    button.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true }));
  });
  await settle();
}

const readAlert = () => container.querySelector('[role="alert"]')?.textContent ?? "";

beforeEach(() => {
  mocks.authUid = "owner";
  mocks.getRequest.mockReset().mockResolvedValue(claudeCodeRequest);
  mocks.approve.mockReset().mockResolvedValue(approved);
  mocks.deny.mockReset();
  mocks.leaveForUrl.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("ConnectPage (AC10)", () => {
  it("names the app, the client host and the host the user returns to", async () => {
    await renderPage();

    expect(mocks.getRequest).toHaveBeenCalledWith({ id: "req_1" });
    const facts = [...container.querySelectorAll("dt")].map((term) => [
      term.textContent,
      term.nextElementSibling?.textContent,
    ]);
    expect(facts).toEqual([
      ["App", "claude.ai"],
      ["Returns you to", "localhost:53124"],
    ]);
    expect(container.textContent).toContain("Claude Code wants to connect to your VEGA account.");
  });

  it("warns, before the buttons, to approve only a connection the user started", async () => {
    await renderPage();

    const warning = "Only approve if you just started this from Claude Code yourself.";
    const text = container.textContent ?? "";
    expect(text).toContain(warning);
    expect(text).toContain("If a link or a message brought you here, choose Deny.");
    expect(text.indexOf(warning)).toBeLessThan(text.indexOf("Approve"));
    expect(text).toContain("returns to a program on this device");
  });

  it("leaves the device warning out for an app that returns to a website", async () => {
    mocks.getRequest.mockResolvedValue({
      clientName: "ChatGPT",
      clientHost: "chatgpt.com",
      redirectHost: "chatgpt.com",
      requestedScope: "read",
    });
    await renderPage();

    const text = container.textContent ?? "";
    expect(text).toContain("Only approve if you just started this from ChatGPT yourself.");
    expect(text).not.toContain("a program on this device");
  });

  it("has one h1 and puts focus on it", async () => {
    await renderPage();

    const headings = container.querySelectorAll("h1");
    expect(headings).toHaveLength(1);
    expect(document.activeElement).toBe(headings[0]);
  });

  it("pre-selects Read only whatever the app asked for, and marks the choice with aria-pressed", async () => {
    await renderPage();

    expect(requireButton("Read only").getAttribute("aria-pressed")).toBe("true");
    expect(requireButton("Read and write").getAttribute("aria-pressed")).toBe("false");
    expect(container.textContent).toContain("It can't change anything.");

    await pressWithKeyboard(requireButton("Read and write"), " ");

    expect(requireButton("Read only").getAttribute("aria-pressed")).toBe("false");
    expect(requireButton("Read and write").getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("create, change and delete records");
  });

  it("keeps every control a focusable button in reading order", async () => {
    await renderPage();

    const controls = [...container.querySelectorAll("button")];
    expect(controls.map((button) => button.textContent?.trim())).toEqual([
      "Read only",
      "Read and write",
      "Approve",
      "Deny",
    ]);
    for (const control of controls) {
      expect(control.disabled).toBe(false);
      expect(control.tabIndex).toBe(0);
    }
  });

  it("approves from the keyboard with the chosen scope and the browser time zone, then leaves", async () => {
    await renderPage();
    await pressWithKeyboard(requireButton("Read and write"), "Enter");
    await pressWithKeyboard(requireButton("Approve"), "Enter");

    expect(mocks.approve).toHaveBeenCalledWith({
      id: "req_1",
      scope: "write",
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    expect(mocks.leaveForUrl).toHaveBeenCalledWith(approved.redirectUrl);
  });

  it("denies from the keyboard and leaves for the app's error redirect", async () => {
    const denied = { redirectUrl: "http://localhost:53124/callback?error=access_denied&state=s" };
    mocks.deny.mockResolvedValue(denied);
    await renderPage();
    await pressWithKeyboard(requireButton("Deny"), " ");

    expect(mocks.deny).toHaveBeenCalledWith({ id: "req_1" });
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(mocks.leaveForUrl).toHaveBeenCalledWith(denied.redirectUrl);
  });

  it("locks the controls while approving", async () => {
    let finishApproval: (outcome: OauthConsentOutcome) => void = () => undefined;
    mocks.approve.mockReturnValue(
      new Promise<OauthConsentOutcome>((resolve) => {
        finishApproval = resolve;
      }),
    );
    await renderPage();
    await pressWithKeyboard(requireButton("Approve"), "Enter");

    expect(requireButton("Approve").querySelector('[role="status"]')).not.toBeNull();
    for (const name of ["Read only", "Read and write", "Approve", "Deny"]) {
      expect(requireButton(name).disabled).toBe(true);
    }

    await act(async () => finishApproval(approved));
    expect(mocks.leaveForUrl).toHaveBeenCalledTimes(1);
  });

  it("announces a failed approval and lets the user retry", async () => {
    mocks.approve.mockRejectedValueOnce(new Error("offline"));
    await renderPage();
    await pressWithKeyboard(requireButton("Approve"), "Enter");

    expect(readAlert()).toBe("Couldn't approve. Try again.");
    expect(mocks.leaveForUrl).not.toHaveBeenCalled();

    await pressWithKeyboard(requireButton("Approve"), "Enter");
    expect(readAlert()).toBe("");
    expect(mocks.leaveForUrl).toHaveBeenCalledWith(approved.redirectUrl);
  });

  it("explains the connection limit", async () => {
    mocks.approve.mockRejectedValueOnce(
      new TRPCClientError("connection limit reached: revoke one first"),
    );
    await renderPage();
    await pressWithKeyboard(requireButton("Approve"), "Enter");

    expect(readAlert()).toContain("You have 10 connected apps.");
  });

  it.each([
    ["an expired or unknown request", "?request=req_gone"],
    ["a link with no request", ""],
  ])("shows a message and no actions for %s", async (_case, search) => {
    mocks.getRequest.mockRejectedValue(buildNotFound());
    await renderPage(search);

    expect(readAlert()).toContain("This request has expired or doesn't exist.");
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  it("drops the actions when the request expires before the answer lands", async () => {
    mocks.approve.mockRejectedValueOnce(buildNotFound());
    await renderPage();
    await pressWithKeyboard(requireButton("Approve"), "Enter");

    expect(readAlert()).toContain("This request has expired or doesn't exist.");
    expect(findButton("Approve")).toBeUndefined();
  });

  it("offers a retry when the request could not be loaded", async () => {
    mocks.getRequest.mockRejectedValueOnce(new Error("offline"));
    await renderPage();

    expect(readAlert()).toBe("Couldn't load the request.");
    expect(findButton("Approve")).toBeUndefined();

    await pressWithKeyboard(requireButton("Retry"), "Enter");
    expect(readAlert()).toBe("");
    expect(findButton("Approve")).toBeDefined();
  });

  it("asks a signed-out visitor to sign in and loads nothing", async () => {
    mocks.authUid = null;
    await renderPage();

    expect(container.querySelector('form[aria-label="Sign in"]')).not.toBeNull();
    expect(container.textContent).toContain("Sign in to choose what this app may do.");
    expect(mocks.getRequest).not.toHaveBeenCalled();
    expect(findButton("Approve")).toBeUndefined();
  });

  it("refuses to show the choice inside a frame", async () => {
    const top = vi.spyOn(window, "top", "get").mockReturnValue({} as Window);
    try {
      await renderPage();
      expect(readAlert()).toBe("Open this page in its own tab to continue.");
      expect(mocks.getRequest).not.toHaveBeenCalled();
      expect(container.querySelectorAll("button")).toHaveLength(0);
    } finally {
      top.mockRestore();
    }
  });
});
