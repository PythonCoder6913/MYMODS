
"use strict";

import * as tldts from "./lib/tldts.esm.min.js";

function getSiteKey(url) {
    if (typeof url !== "string" || !url) {
        return null;
    }

    try {
        const parsedUrl = new URL(url);

        if (!["http:", "https:"].includes(parsedUrl.protocol)) {
            return null;
        }

        const result = tldts.parse(parsedUrl.hostname, {
            allowPrivateDomains: true
        });

        return result.domain ?? null;

    } catch {
        return null;
    }
}

console.log("[PV] tldts loaded:", typeof tldts.parse);

let debugWriteQueue = Promise.resolve();

function pvLog(event, details = {}) {
    debugWriteQueue = debugWriteQueue.then(async () => {
        const data = await chrome.storage.local.get("pvBackgroundLogs");

        const logs = Array.isArray(data.pvBackgroundLogs)
            ? data.pvBackgroundLogs
            : [];

        logs.push({
            timestamp: Date.now(),
            event,
            details
        });

        await chrome.storage.local.set({
            pvBackgroundLogs: logs.slice(-100)
        });
    }).catch(() => {});

    return debugWriteQueue;
}

let creatingOffscreen = null;

// Kiểm tra Offscreen Document đã tồn tại chưa.
async function hasOffscreenDocument() {
    const url = chrome.runtime.getURL("offscreen.html");

    const contexts = await chrome.runtime.getContexts({
        contextTypes: ["OFFSCREEN_DOCUMENT"],
        documentUrls: [url]
    });

    return contexts.length > 0;
}

// Tạo Offscreen Document nếu chưa có.
async function ensureOffscreenDocument() {
    console.log("[PV] Checking Offscreen Document...");
    console.log("[PV] Offscreen exists:", await hasOffscreenDocument());

    if (await hasOffscreenDocument()) return;

    if (!creatingOffscreen) {
        creatingOffscreen = chrome.offscreen.createDocument({
            url: "offscreen.html",
            reasons: ["USER_MEDIA"],
            justification: "Process tab audio with adjustable volume."
        }).finally(() => {
            creatingOffscreen = null;
        });
    }

    await creatingOffscreen;

    console.log("[PV] Offscreen creation completed.");
}

// Gửi lệnh đến Offscreen Document.
async function sendToOffscreen(message) {
    const result = await chrome.runtime.sendMessage({
        ...message,
        target: "offscreen"
    });

    if (!result) {
        throw new Error("Audio processor did not respond.");
    }

    return result;
}

// Lấy trạng thái capture thực tế.
async function getCaptureState() {
    const capturedTabs = await chrome.tabCapture.getCapturedTabs();

    const activeTabs = capturedTabs.filter(tab =>
        tab.status === "active" ||
        tab.status === "pending"
    );

    return {
        isActive: activeTabs.length > 0,
        tabs: activeTabs
    };
}

// Cập nhật cấu hình website mà không làm mất các trường khác.
async function updateSiteSettings(siteKey, updates) {
    const saved = await chrome.storage.local.get({
        siteSettings: {}
    });

    const siteSettings = saved.siteSettings || {};
    const currentSettings = siteSettings[siteKey] || {};

    siteSettings[siteKey] = {
        ...currentSettings,
        ...updates
    };

    await chrome.storage.local.set({
        siteSettings
    });

    return siteSettings[siteKey];
}

// Lấy trạng thái popup.
async function getPopupStatus() {
    const [tab] = await chrome.tabs.query({
        active: true,
        lastFocusedWindow: true
    });

    const siteKey = tab?.url
        ? getSiteKey(tab.url)
        : null;

    const captureState = await getCaptureState();

    const isActive = captureState.tabs.some(
        capturedTab => capturedTab.tabId === tab?.id
    );

    const saved = await chrome.storage.local.get({
        siteSettings: {},
        volume: 100
    });

    const siteSettings = siteKey
        ? saved.siteSettings[siteKey] || {}
        : {};

    const volume = siteKey
        ? (
            siteSettings.volume ??
            saved.volume
        )
        : 100;

    // Website mới hoặc dữ liệu cũ chưa có enabled đều mặc định Disable.
    const enabled = siteSettings.enabled === true;

    return {
        success: true,
        isActive,
        enabled,
        siteKey,
        volume
    };
}

// Bắt đầu xử lý âm thanh của tab hiện tại.
async function startCapture() {
    await pvLog("START_CAPTURE requested");

    const [tab] = await chrome.tabs.query({
        active: true,
        lastFocusedWindow: true
    });

    if (!tab?.id || !tab.url) {
        throw new Error("No active tab found.");
    }

    const siteKey = getSiteKey(tab.url);

    if (!siteKey) {
        throw new Error("This website is not supported.");
    }

    // Lưu lựa chọn Enable của website.
    await updateSiteSettings(siteKey, {
        enabled: true
    });

    // Chỉ kiểm tra tab hiện tại.
    const state = await getCaptureState();

    const alreadyCaptured = state.tabs.some(
        capturedTab => capturedTab.tabId === tab.id
    );

    if (alreadyCaptured) {
        const saved = await chrome.storage.local.get({
            siteSettings: {},
            volume: 100
        });

        const volume =
            saved.siteSettings[siteKey]?.volume ??
            saved.volume;

        return {
            success: true,
            tabId: tab.id,
            siteKey,
            volume
        };
    }

    await pvLog("Website identified", {
        tabId: tab.id,
        url: tab.url,
        siteKey
    });

    await ensureOffscreenDocument();

    const streamId = await chrome.tabCapture.getMediaStreamId({
        targetTabId: tab.id
    });

    await pvLog("Stream ID obtained", {
        tabId: tab.id,
        hasStreamId: Boolean(streamId)
    });

    const result = await sendToOffscreen({
        action: "START_CAPTURE",
        tabId: tab.id,
        streamId
    });

    if (!result.success) {
        throw new Error(
            result.error || "Capture failed."
        );
    }

    // Khôi phục âm lượng riêng của website.
    const saved = await chrome.storage.local.get({
        siteSettings: {},
        volume: 100
    });

    const siteVolume =
        saved.siteSettings[siteKey]?.volume ??
        saved.volume;

    const volumeResult = await sendToOffscreen({
        action: "SET_VOLUME",
        tabId: tab.id,
        volume: siteVolume
    });

    if (!volumeResult.success) {
        await sendToOffscreen({
            action: "STOP_CAPTURE",
            tabId: tab.id
        });

        throw new Error(
            volumeResult.error ||
            "Could not restore volume."
        );
    }

    await pvLog("Capture started successfully", {
        tabId: tab.id,
        siteKey,
        volume: siteVolume
    });

    return {
        success: true,
        tabId: tab.id,
        siteKey,
        volume: siteVolume
    };
}

// Dừng xử lý âm thanh.
async function stopCapture() {
    await pvLog("STOP_CAPTURE requested");

    const [tab] = await chrome.tabs.query({
        active: true,
        lastFocusedWindow: true
    });

    if (!tab?.id || !tab.url) {
        throw new Error("No active tab found.");
    }

    const siteKey = getSiteKey(tab.url);

    if (!siteKey) {
        throw new Error("This website is not supported.");
    }

    // Lưu lựa chọn Disable, kể cả khi tab chưa capture.
    await updateSiteSettings(siteKey, {
        enabled: false
    });

    const state = await getCaptureState();

    const isThisTabCaptured = state.tabs.some(
        capturedTab => capturedTab.tabId === tab.id
    );

    if (isThisTabCaptured && await hasOffscreenDocument()) {
        await sendToOffscreen({
            action: "STOP_CAPTURE",
            tabId: tab.id
        });
    }

    await pvLog("STOP_CAPTURE completed", {
        tabId: tab.id,
        siteKey
    });

    return { success: true };
}

// Cập nhật âm lượng.
async function setVolume(value) {
    if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > 200
    ) {
        throw new Error("Volume must be between 0 and 200.");
    }

    const [tab] = await chrome.tabs.query({
        active: true,
        lastFocusedWindow: true
    });

    if (!tab?.id || !tab.url) {
        throw new Error("No valid tab found.");
    }

    const siteKey = getSiteKey(tab.url);

    if (!siteKey) {
        throw new Error("This website is not supported.");
    }

    // Chỉ cập nhật volume, giữ nguyên enabled.
    await updateSiteSettings(siteKey, {
        volume: value
    });

    const state = await getCaptureState();

    const isThisTabCaptured = state.tabs.some(
        capturedTab => capturedTab.tabId === tab.id
    );

    if (isThisTabCaptured) {
        const result = await sendToOffscreen({
            action: "SET_VOLUME",
            tabId: tab.id,
            volume: value
        });

        if (!result.success) {
            throw new Error(
                result.error || "Could not change volume."
            );
        }
    }

    return {
        success: true,
        volume: value,
        siteKey,
        tabId: tab.id
    };
}

// Xử lý thông báo từ popup.
chrome.runtime.onMessage.addListener(
    (message, sender, sendResponse) => {
        if (message.target !== "background") return;

        (async () => {
            switch (message.action) {
                case "START_CAPTURE":
                    return await startCapture();

                case "STOP_CAPTURE":
                    return await stopCapture();

                case "SET_VOLUME":
                    return await setVolume(message.volume);

                case "GET_STATUS":
                    return await getPopupStatus();

                default:
                    throw new Error("Unknown action.");
            }
        })()
            .then(sendResponse)
            .catch(error => {
                sendResponse({
                    success: false,
                    error: error.message
                });
            });

        return true;
    }
);

// Đồng bộ khi trạng thái capture thay đổi.
chrome.tabCapture.onStatusChanged.addListener(async info => {
    await pvLog("Tab capture status changed", {
        tabId: info.tabId,
        status: info.status
    });

    if (
        info.status !== "stopped" &&
        info.status !== "error"
    ) {
        return;
    }

    if (await hasOffscreenDocument()) {
        try {
            await sendToOffscreen({
                action: "STOP_CAPTURE",
                tabId: info.tabId
            });
        } catch (error) {
            console.error(
                "Capture cleanup failed:",
                error
            );
        }
    }

    await pvLog("Tab session cleanup completed", {
        tabId: info.tabId
    });
});
