
import { supabase } from "./supabase.js";

// DOM elements
const resetForm = document.getElementById("resetPasswordForm");

const newPasswordInput =
    document.getElementById("newPassword");

const confirmPasswordInput =
    document.getElementById("confirmPassword");

const resetButton =
    document.getElementById("resetButton");

const resetMessage =
    document.getElementById("resetMessage");

// Recovery state
let recoveryVerified = false;

// Show reset form
function showResetForm() {
    recoveryVerified = true;
    resetForm.hidden = false;
    resetMessage.textContent = "";
}

// Show error
function showError(message) {
    recoveryVerified = false;
    resetForm.hidden = true;
    resetMessage.textContent = message;
}

// Listen for Supabase password recovery event
supabase.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") {
        showResetForm();
    }
});

// Check for errors in the recovery URL
const urlParams = new URLSearchParams(window.location.search);
const hashParams = new URLSearchParams(
    window.location.hash.substring(1)
);

const recoveryError =
    urlParams.get("error_description") ||
    hashParams.get("error_description");

if (recoveryError) {
    showError(
        "Your recovery link is invalid or expired. Please request a new one."
    );
} else {
    resetMessage.textContent =
        "Waiting for a valid password recovery link...";
}

// Handle password update
resetForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (!recoveryVerified) {
        showError("Please open a valid recovery link first.");
        return;
    }

    const newPassword = newPasswordInput.value;
    const confirmPassword = confirmPasswordInput.value;

    if (newPassword !== confirmPassword) {
        resetMessage.textContent =
            "Passwords do not match.";
        return;
    }

    if (newPassword.length < 8) {
        resetMessage.textContent =
            "Password must contain at least 8 characters.";
        return;
    }

    resetButton.disabled = true;
    resetButton.textContent = "Updating...";

    try {
        const { error } = await supabase.auth.updateUser({
            password: newPassword
        });

        if (error) {
            throw error;
        }

        resetMessage.textContent =
            "Password updated successfully! Redirecting...";

        recoveryVerified = false;

        await supabase.auth.signOut();

        setTimeout(() => {
            window.location.replace("index.html");
        }, 1500);

    } catch (error) {
        console.error("Password reset failed:", error);

        resetMessage.textContent =
            error.message || "Unable to update password.";

        resetButton.disabled = false;
        resetButton.textContent = "Update password";
    }
});
