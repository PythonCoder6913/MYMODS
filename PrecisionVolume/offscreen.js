
(() => {
    "use strict";

    let debugWriteQueue = Promise.resolve();

    function pvLog(event, details = {}) {
        debugWriteQueue = debugWriteQueue.then(async () => {
            const data = await chrome.storage.local.get("pvOffscreenLogs");

            const logs = Array.isArray(data.pvOffscreenLogs)
                ? data.pvOffscreenLogs
                : [];

            logs.push({
                timestamp: Date.now(),
                event,
                details
            });

            await chrome.storage.local.set({
                pvOffscreenLogs: logs.slice(-100)
            });
        }).catch(() => {});

        return debugWriteQueue;
    }

    // Mỗi tab có một audio session riêng.
    const sessions = new Map();

    async function startCapture(tabId, streamId) {
        if (!Number.isInteger(tabId)) {
            throw new Error("Invalid tab ID.");
        }

        if (!streamId) {
            throw new Error("Missing stream ID.");
        }

        // Chỉ dừng phiên cũ của chính tab này.
        await stopCapture(tabId);

        let session = null;

        try {
            const mediaStream =
                await navigator.mediaDevices.getUserMedia({
                    audio: {
                        mandatory: {
                            chromeMediaSource: "tab",
                            chromeMediaSourceId: streamId
                        }
                    },
                    video: false
                });

            const audioContext = new AudioContext();

            const sourceNode =
                audioContext.createMediaStreamSource(mediaStream);

            const gainNode = audioContext.createGain();

            session = {
                tabId,
                mediaStream,
                audioContext,
                sourceNode,
                gainNode,
                volume: 100
            };

            sessions.set(tabId, session);

            gainNode.gain.value = 1;

            sourceNode.connect(gainNode);
            gainNode.connect(audioContext.destination);

            await audioContext.resume();

            await pvLog("Capture started", {
                tabId,
                audioTracks: mediaStream.getAudioTracks().length,
                audioContextState: audioContext.state
            });

            return true;

        } catch (error) {
            await stopCapture(tabId);

            await pvLog("Capture failed", {
                tabId,
                name: error.name,
                message: error.message
            });

            throw error;
        }
    }

    function setVolume(tabId, percent) {
        const value = Number(percent);

        if (
            !Number.isFinite(value) ||
            value < 0 ||
            value > 200
        ) {
            throw new RangeError(
                "Volume must be between 0 and 200."
            );
        }

        const session = sessions.get(tabId);

        if (!session) {
            throw new Error("No audio session found for this tab.");
        }

        session.volume = value;

        session.gainNode.gain.setTargetAtTime(
            value / 100,
            session.audioContext.currentTime,
            0.015
        );

        return {
            tabId,
            volume: value
        };
    }

    async function stopCapture(tabId) {
        const session = sessions.get(tabId);

        if (!session) {
            return false;
        }

        // Xóa khỏi Map trước khi dọn dẹp.
        sessions.delete(tabId);

        session.mediaStream.getTracks().forEach(track => {
            track.stop();
        });

        session.sourceNode.disconnect();
        session.gainNode.disconnect();

        if (session.audioContext.state !== "closed") {
            await session.audioContext.close();
        }

        await pvLog("Capture stopped", {
            tabId,
            remainingSessions: sessions.size
        });

        return true;
    }

    chrome.runtime.onMessage.addListener(
        (message, sender, sendResponse) => {
            if (message.target !== "offscreen") {
                return;
            }

            if (message.action === "START_CAPTURE") {
                startCapture(message.tabId, message.streamId)
                    .then(() => {
                        sendResponse({ success: true });
                    })
                    .catch(error => {
                        sendResponse({
                            success: false,
                            error: error.message
                        });
                    });

                return true;
            }

            if (message.action === "SET_VOLUME") {
                try {
                    const result = setVolume(
                        message.tabId,
                        message.volume
                    );

                    sendResponse({
                        success: true,
                        ...result
                    });
                } catch (error) {
                    sendResponse({
                        success: false,
                        error: error.message
                    });
                }

                return;
            }

            if (message.action === "STOP_CAPTURE") {
                stopCapture(message.tabId)
                    .then(() => {
                        sendResponse({ success: true });
                    })
                    .catch(error => {
                        sendResponse({
                            success: false,
                            error: error.message
                        });
                    });

                return true;
            }

            if (message.action === "GET_SESSIONS") {
                sendResponse({
                    success: true,
                    sessions: Array.from(
                        sessions.values(),
                        session => ({
                            tabId: session.tabId,
                            volume: session.volume
                        })
                    )
                });

                return;
            }
        }
    );

    console.log(
        "[PrecisionVolume] Multi-tab audio processor ready."
    );

})();
