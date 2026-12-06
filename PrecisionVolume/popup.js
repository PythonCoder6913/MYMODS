
"use strict";

// DOM elements
const slider = document.getElementById("volumeSlider");
const input = document.getElementById("volumeInput");
const display = document.getElementById("volumeDisplay");

const enableButton = document.getElementById("enableButton");
const muteButton = document.getElementById("muteButton");
const resetButton = document.getElementById("resetButton");

const statusIndicator = document.getElementById("statusIndicator");
const statusText = document.getElementById("statusText");
const errorMessage = document.getElementById("errorMessage");
const debugLog = document.getElementById("debugLog");
const refreshLogsButton = document.getElementById("refreshLogsButton");

// State
let currentVolume = 100;
let previousVolume = 100;
let isActive = false;
let isEnabled = false;
let isMuted = false;
let isBusy = false;

// Đảm bảo các lệnh thay đổi âm lượng chạy theo thứ tự.
let volumeQueue = Promise.resolve();


// Gửi lệnh đến Background Service Worker.
async function sendCommand(action, extra = {}) {
    return await chrome.runtime.sendMessage({
        target: "background",
        action,
        ...extra
    });
}


// Hiển thị lỗi.
function showError(message) {
    errorMessage.textContent = message || "";
}


// Cập nhật giao diện âm lượng.
function updateDisplay(value) {
    currentVolume = value;

    slider.value = value;
    input.value = value;
    display.textContent = `${value}%`;
}


// Cập nhật trạng thái.
function setStatus(active, enabled) {
    isActive = active;
    isEnabled = enabled;

    statusText.textContent = active
        ? "Active"
        : "Inactive";

    statusIndicator.classList.toggle("active", active);

    // Nút phản ánh trạng thái Enable đã lưu,
    // không chỉ trạng thái capture thực tế.
    enableButton.textContent = enabled
        ? "Disable"
        : "Enable";
}


// Cập nhật âm lượng.
async function applyVolume(value) {
    if (
        !Number.isFinite(value) ||
        value < 0 ||
        value > 200
    ) {
        return;
    }

    updateDisplay(value);
    isMuted = value === 0;

    if (value > 0) {
        previousVolume = value;
    }

    volumeQueue = volumeQueue.then(async () => {
        try {
            const result = await sendCommand(
                "SET_VOLUME",
                { volume: value }
            );

            if (!result?.success) {
                throw new Error(
                    result?.error || "Could not change volume."
                );
            }

            showError("");
        } catch (error) {
            showError(error.message);
        }
    });

    await volumeQueue;
}


// Bật hoặc tắt capture.
async function toggleCapture() {
    if (isBusy) return;

    isBusy = true;
    enableButton.disabled = true;
    showError("");

    try {
        if (!isEnabled) {
            const result = await sendCommand("START_CAPTURE");

            if (!result?.success) {
                throw new Error(
                    result?.error || "Could not enable capture."
                );
            }

        } else {
            const result = await sendCommand("STOP_CAPTURE");

            if (!result?.success) {
                throw new Error(
                    result?.error || "Could not stop capture."
                );
            }
        }

        await loadState(false);

    } catch (error) {
        showError(error.message);
        await loadState(false);

    } finally {
        isBusy = false;
        enableButton.disabled = false;
    }
}


// Bật/tắt Mute.
async function toggleMute() {
    if (isMuted) {
        const restoreVolume = previousVolume > 0
            ? previousVolume
            : 100;

        await applyVolume(restoreVolume);
    } else {
        previousVolume = currentVolume;
        await applyVolume(0);
    }
}


// Reset về 100%.
async function resetVolume() {
    isMuted = false;
    await applyVolume(100);
}


// Khôi phục trạng thái khi mở popup.
// Nếu website đã Enable, tự động bắt đầu capture.
async function loadState(autoStart = true) {
    try {
        const state = await sendCommand("GET_STATUS");

        if (!state?.success) {
            throw new Error(
                state?.error || "Could not read capture status."
            );
        }

        const savedVolume = Number(state.volume);

        currentVolume =
            Number.isFinite(savedVolume) &&
            savedVolume >= 0 &&
            savedVolume <= 200
                ? savedVolume
                : 100;

        previousVolume = currentVolume > 0
            ? currentVolume
            : 100;

        isMuted = currentVolume === 0;

        updateDisplay(currentVolume);

        setStatus(
            state.isActive,
            state.enabled
        );

        // Tự động capture nếu website đã được Enable.
        if (autoStart && state.enabled && !state.isActive) {
            enableButton.disabled = true;

            const result = await sendCommand("START_CAPTURE");

            if (!result?.success) {
                throw new Error(
                    result?.error || "Automatic capture failed."
                );
            }

            // Đọc lại trạng thái capture thực tế.
            const updatedState = await sendCommand("GET_STATUS");

            if (updatedState?.success) {
                setStatus(
                    updatedState.isActive,
                    updatedState.enabled
                );
            }
        }

        showError("");

    } catch (error) {
        showError(error.message);
    } finally {
        enableButton.disabled = false;
    }
}


const elementsToCheck = {
    volumeSlider: slider,
    volumeInput: input,
    enableButton,
    muteButton,
    resetButton,
    debugLog,
    refreshLogsButton
};

const missingElements = Object.entries(elementsToCheck)
    .filter(([, element]) => !element)
    .map(([id]) => id);

debugLog && (debugLog.textContent =
    missingElements.length
        ? "Missing HTML elements: " + missingElements.join(", ")
        : "All HTML elements found."
);


// Event listeners
slider?.addEventListener("input", () => {
    applyVolume(Number(slider.value));
});

input.addEventListener("change", () => {
    const value = Number(input.value);

    if (
        !Number.isFinite(value) ||
        input.value.trim() === "" ||
        value < 0 ||
        value > 200
    ) {
        showError("Enter a value between 0 and 200.");
        input.value = currentVolume;
        return;
    }

    showError("");
    applyVolume(value);
});

enableButton.addEventListener("click", toggleCapture);

muteButton.addEventListener("click", toggleMute);

resetButton.addEventListener("click", resetVolume);


// Debug logs
async function refreshDebugLogs() {
    const data = await chrome.storage.local.get([
        "pvBackgroundLogs",
        "pvOffscreenLogs",
        "pvTestLog"
    ]);

    const backgroundLogs = (data.pvBackgroundLogs || []).map(log => ({
        ...log,
        source: "Background"
    }));

    const offscreenLogs = (data.pvOffscreenLogs || []).map(log => ({
        ...log,
        source: "Offscreen"
    }));

    const allLogs = [
        ...backgroundLogs,
        ...offscreenLogs
    ].sort((a, b) => a.timestamp - b.timestamp);

    const logsText = allLogs.length
        ? allLogs.map(log => {
            const time = new Date(log.timestamp).toLocaleTimeString();

            return `[${time}] [${log.source}] ${log.event} ${
                JSON.stringify(log.details)
            }`;
        }).join("\n")
        : "No logs yet.";

    debugLog.textContent =
        `${data.pvTestLog || "Background test not found."}\n\n${logsText}`;
}

if (refreshLogsButton) {
    refreshLogsButton.addEventListener("click", refreshDebugLogs);
} else {
    debugLog.textContent = "ERROR: refreshLogsButton not found.";
}


// Khởi tạo popup.
loadState();
