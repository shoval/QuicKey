import { describe, it, expect, beforeEach, vi } from "vitest";

	// when the popup is hidden in a tab, it can be pinned as the first tab of
	// the window it's stashed in, instead of being moved to the end of the
	// strip.  showing the popup moves the tab into a popup window, which drops
	// the pin, so it has to be pinned again on every hide.

vi.mock("@/background/screen", () => ({
	getScreenFromWindow: () => ({
		left: 0,
		top: 0,
		width: 1920,
		height: 1080,
		right: 1920,
		bottom: 1080,
	}),
}));

beforeEach(() => {
	vi.restoreAllMocks();
	chrome.storage.local.clear();
	chrome.tabs._seed([
		{ id: 1, url: "https://a.example.com/", windowId: 1, active: true },
		{ id: 2, url: "https://b.example.com/", windowId: 1 },
	]);
	chrome.runtime._setContexts([]);
	vi.spyOn(chrome.tabs, "move");
	vi.spyOn(chrome.tabs, "update");
});

async function loadPopupWindow(
	hideBehavior = "tab")
{
	vi.resetModules();

	const { default: popupWindow } = await import("@/background/popup-window");

	popupWindow.loadHideBehavior(hideBehavior);

	return popupWindow;
}

async function activeTab()
{
	const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });

	return tab;
}

function popupTab(
	popupWindow)
{
	return chrome.tabs._dump().tabs.find(({ id }) => id === popupWindow.tabID);
}

function pinCalls()
{
	return chrome.tabs.update.mock.calls.filter(([, props]) => "pinned" in props);
}


describe("popup-window pinned tab", () => {
	it("pins the hidden tab and moves it to the front by default", async () => {
		const popupWindow = await loadPopupWindow();
		const target = await activeTab();

		await popupWindow.create(target);
		expect(popupWindow.pinTab).toBe(true);

		chrome.tabs.move.mockClear();
		await popupWindow.hide(true, target);

		const tab = popupTab(popupWindow);

		expect(tab.windowId).toBe(1);
		expect(tab.pinned).toBe(true);
		expect(chrome.tabs.move).toHaveBeenNthCalledWith(1, tab.id, { windowId: 1, index: 0 });
		expect(chrome.tabs.update).toHaveBeenCalledWith(tab.id, { pinned: true });
			// the fake appends moved tabs to the end, so the pinned tab still
			// has to be moved to the front
		expect(chrome.tabs.move).toHaveBeenLastCalledWith(tab.id, { index: 0 });
	});

	it("pins the tab again after it's shown and hidden", async () => {
		const popupWindow = await loadPopupWindow();
		const target = await activeTab();

		await popupWindow.create(target);
		await popupWindow.hide(true, target);
		await popupWindow.show(target);

		expect(popupTab(popupWindow).windowId).not.toBe(1);

		chrome.tabs.update.mockClear();
		await popupWindow.hide(true, target);

		expect(popupTab(popupWindow).windowId).toBe(1);
		expect(pinCalls()).toEqual([[popupWindow.tabID, { pinned: true }]]);
	});

	it("leaves the tab unpinned at the end when the option is off", async () => {
		const popupWindow = await loadPopupWindow();
		const target = await activeTab();

		popupWindow.loadPinTab(false);
		await popupWindow.create(target);
		chrome.tabs.move.mockClear();
		await popupWindow.hide(true, target);

		expect(popupTab(popupWindow).pinned).toBe(false);
		expect(chrome.tabs.move).toHaveBeenCalledExactlyOnceWith(popupWindow.tabID, { windowId: 1, index: -1 });
		expect(pinCalls()).toEqual([]);
	});

	it("doesn't pin when the behind behavior falls back to a tab", async () => {
		const popupWindow = await loadPopupWindow("behind");
		const target = await activeTab();

		await popupWindow.create(target);
			// no target to hide behind, as when a devtools window is focused
		await popupWindow.hide(true, null);

		expect(popupTab(popupWindow).windowId).toBe(1);
		expect(popupTab(popupWindow).pinned).toBe(false);
		expect(pinCalls()).toEqual([]);
	});

	it("unpins and re-pins an already hidden tab when the option changes", async () => {
		const popupWindow = await loadPopupWindow();
		const target = await activeTab();

		await popupWindow.create(target);
		await popupWindow.hide(true, target);
		expect(popupTab(popupWindow).pinned).toBe(true);

		chrome.tabs.move.mockClear();
		popupWindow.pinTab = false;
		await vi.waitFor(() => expect(chrome.tabs.move).toHaveBeenCalled());

		expect(popupTab(popupWindow).pinned).toBe(false);
		expect(chrome.tabs.move).toHaveBeenLastCalledWith(popupWindow.tabID, { index: -1 });

		popupWindow.pinTab = true;
		await vi.waitFor(() => expect(popupTab(popupWindow).pinned).toBe(true));
	});

	it("doesn't touch the tab when the option changes while the popup is showing", async () => {
		const popupWindow = await loadPopupWindow();
		const target = await activeTab();

		await popupWindow.create(target);
		chrome.tabs.update.mockClear();
		popupWindow.pinTab = false;
		popupWindow.pinTab = true;

		expect(pinCalls()).toEqual([]);
	});

	it("still hides the tab if pinning it fails", async () => {
		const popupWindow = await loadPopupWindow();
		const target = await activeTab();

		await popupWindow.create(target);
		chrome.tabs.update.mockImplementation(() => Promise.reject(new Error("Tabs cannot be edited right now")));
		await popupWindow.hide(true, target);

		expect(popupTab(popupWindow).windowId).toBe(1);

			// and the next show() still moves it into a popup window
		chrome.tabs.update.mockRestore();
		await popupWindow.show(target);
		expect(popupTab(popupWindow).windowId).not.toBe(1);
	});
});
